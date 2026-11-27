import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  loadSanitizedAstroConfig,
  normalizeBasePath,
  normalizeLocalesConfig,
  sanitizeImageConfig,
  sanitizeUserIntegrations,
} from '../src/core/config-loader.js';

describe('config-loader', () => {
  it('normalizes base paths consistently for dev and static build', () => {
    expect(normalizeBasePath(undefined, 'dev')).toBe('/');
    expect(normalizeBasePath(undefined, 'build')).toBe('/');
    expect(normalizeBasePath('/demo/', 'build')).toBe('/demo');
    expect(normalizeBasePath('/', 'dev')).toBe('/');
  });

  it('strips deployment/adapter integrations and preserves UI framework integrations', () => {
    const res = sanitizeUserIntegrations([
      { name: '@astrojs/react' },
      { name: '@astrojs/cloudflare' },
      { name: '@astrojs/sitemap' },
      { name: 'astro-stargazer' },
      { name: '@astrojs/mdx' },
    ]);
    expect(res.map((i) => i.name)).toEqual(['@astrojs/react', '@astrojs/mdx']);
  });

  it('strips adapter-specific image services like cloudflare compile/runtime split', () => {
    expect(sanitizeImageConfig({ service: { build: 'compile', runtime: 'passthrough' }, domains: ['a.com'] })).toEqual({
      domains: ['a.com'],
    });
    expect(
      sanitizeImageConfig({ service: { entrypoint: '@astrojs/cloudflare/image-service' } })
    ).toEqual({ service: {} });
  });

  it('isolates output/static, removes adapter/trailingSlash conflicts, and bridges content.config.ts', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sg-cfg-'));
    try {
      mkdirSync(join(dir, 'src/components'), { recursive: true });
      mkdirSync(join(dir, 'src/content/blog'), { recursive: true });
      mkdirSync(join(dir, 'stargazer'), { recursive: true });

      writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'hostile-edge-app' }));
      writeFileSync(
        join(dir, 'astro.config.mjs'),
        `export default {
          output: 'server',
          trailingSlash: 'always',
          i18n: { defaultLocale: 'en', locales: ['en', 'pt'], routing: 'manual' },
          integrations: [{ name: '@astrojs/react', hooks: {} }, { name: '@astrojs/cloudflare', hooks: {} }],
        };`
      );
      writeFileSync(join(dir, 'src/middleware.ts'), `export const onRequest = () => new Response('blocked', { status: 403 });`);
      writeFileSync(join(dir, 'src/content.config.ts'), `export const collections = {};`);
      writeFileSync(join(dir, 'stargazer/Canvas.astro'), `<html><body><slot /></body></html>`);
      writeFileSync(join(dir, 'src/components/PureBox.astro'), `<div>Pure</div>`);

      const prepared = await loadSanitizedAstroConfig({
        projectRoot: dir,
        mode: 'dev',
        portOverride: 4411,
      });

      expect(prepared.inlineConfig.configFile).toBe(false);
      expect(prepared.inlineConfig.output).toBe('static');
      expect(prepared.inlineConfig.trailingSlash).toBe('ignore');
      expect((prepared.inlineConfig as any).adapter).toBeUndefined();
      expect((prepared.inlineConfig as any).i18n).toBeUndefined();
      expect(prepared.inlineConfig.security).toEqual({ checkOrigin: false });
      expect(prepared.inlineConfig.srcDir).toBe(join(dir, '.stargazer', 'src'));
      expect(prepared.inlineConfig.integrations?.map((i: any) => i.name)).toEqual([
        '@astrojs/react',
        'astro-stargazer-workshop',
      ]);

      // Verify content bridge exists
      const bridgedCfg = join(dir, '.stargazer/src/content.config.ts');
      expect(existsSync(bridgedCfg)).toBe(true);
      expect(readFileSync(bridgedCfg, 'utf-8')).toContain('../../src/content.config.ts');
      expect(existsSync(join(dir, '.stargazer/src/content'))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('normalizes opt-in locales config with automatic RTL detection and defaults', () => {
    expect(normalizeLocalesConfig(undefined)).toEqual({ locales: [], localeProp: 'lang' });
    expect(normalizeLocalesConfig(['en', 'pt', 'ar', 'en'])).toEqual({
      locales: [
        { code: 'en', label: 'EN', dir: 'ltr' },
        { code: 'pt', label: 'PT', dir: 'ltr' },
        { code: 'ar', label: 'AR', dir: 'rtl' },
      ],
      defaultLocale: 'en',
      localeProp: 'lang',
    });
    expect(
      normalizeLocalesConfig({
        default: 'he',
        prop: 'locale',
        list: [
          { code: 'en', label: 'English' },
          { code: 'he', label: 'עברית' },
        ],
      })
    ).toEqual({
      locales: [
        { code: 'en', label: 'English', dir: 'ltr' },
        { code: 'he', label: 'עברית', dir: 'rtl' },
      ],
      defaultLocale: 'he',
      localeProp: 'locale',
    });
  });
});
