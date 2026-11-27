import { describe, it, expect } from 'vitest';
import {
  generateStoryWrapperSource,
  generateZeroPropWrapperSource,
  generateCategoryWrapperSource,
  generateAllWrappers,
  createScaffoldStorySource,
} from '../src/core/wrapper-generator.js';
import type { DiscoveredStory, StargazerRegistry, ZeroPropComponent } from '../src/types.js';
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

describe('wrapper-generator', () => {
  const story: DiscoveredStory = {
    kind: 'story',
    slug: 'ui-card',
    name: 'Card',
    title: 'UI / Card',
    category: 'UI',
    filePath: './src/components/ui/Card.story.astro',
    canvasPath: '/proj/stargazer/Canvas.astro',
    bodyClass: 'kvbe-legal kvbe-faq',
    layout: 'padded',
    order: 1,
    variants: ['Default', 'Compact'],
  };

  it('generates clean Story wrapper without Overlay Suppressor or wildcards', () => {
    const out = generateStoryWrapperSource(
      story,
      '/proj/.stargazer/src/_generated/story-ui-card.astro',
      '/proj',
      { method: 'data-theme', dark: 'dark', light: 'light' },
      false,
      []
    );
    expect(out).toContain("import Canvas from '../../../stargazer/Canvas.astro'");
    expect(out).toContain("import StoryContent from '../../../src/components/ui/Card.story.astro'");
    expect(out).toContain('bodyClass="kvbe-legal kvbe-faq"');
    expect(out).toContain('window.location.origin');
    expect(out).toContain('data-sg-variant');
    expect(out).not.toContain('suppressOverlays');
    expect(out).not.toContain("postMessage({ type: 'sg-resize', height: h }, '*')");
  });

  it('injects static build variant filtering script when isStaticBuild=true', () => {
    const out = generateStoryWrapperSource(
      story,
      '/proj/.stargazer/src/_generated/story-ui-card.astro',
      '/proj',
      { method: 'data-theme', dark: 'dark', light: 'light' },
      true,
      ['--font-sans']
    );
    expect(out).toContain('data-sg-variant');
    expect(out).toContain('data-sg-single-variant');
  });

  it('injects Astro 7 Fonts API <Font /> inside built-in default canvas', () => {
    const builtinStory: DiscoveredStory = {
      ...story,
      canvasPath: '/pkg/src/layouts/stargazer-default.astro',
    };
    const out = generateStoryWrapperSource(
      builtinStory,
      '/proj/.stargazer/src/_generated/story-ui-card.astro',
      '/proj',
      {},
      false,
      ['--font-sans']
    );
    expect(out).toContain("import { Font } from 'astro:assets';");
    expect(out).toContain('<Font cssVariable="--font-sans" />');
  });

  it('generates Zero-Prop wrapper passing zero props to TargetComponent', () => {
    const zp: ZeroPropComponent = {
      kind: 'auto',
      slug: 'badge',
      name: 'Badge',
      category: 'UI',
      filePath: './src/components/ui/Badge.astro',
      canvasPath: '/proj/stargazer/Canvas.astro',
    };
    const out = generateZeroPropWrapperSource(
      zp,
      '/proj/.stargazer/src/_generated/auto-badge.astro',
      '/proj',
      {},
      false,
      []
    );
    expect(out).toContain('<TargetComponent />');
    expect(out).not.toContain('{...__props}');
  });

  it('injects matched defaultProps into Auto and Category wrappers when provided', () => {
    const zpWithDefaults: ZeroPropComponent = {
      kind: 'auto',
      slug: 'about',
      name: 'About',
      category: 'Sections',
      filePath: './src/components/about/About.astro',
      defaultProps: { lang: 'en' },
      canvasPath: '/proj/stargazer/Canvas.astro',
    };
    const autoOut = generateZeroPropWrapperSource(
      zpWithDefaults,
      '/proj/.stargazer/src/_generated/auto-about.astro',
      '/proj',
      {},
      false,
      []
    );
    expect(autoOut).toContain('const sgDefaultProps = {"lang":"en"};');
    expect(autoOut).toContain('<TargetComponent {...sgDefaultProps} />');
    expect(autoOut).not.toContain('<div style="padding: 2rem;">');

    const catOut = generateCategoryWrapperSource(
      'Sections',
      [],
      [zpWithDefaults],
      '/proj/.stargazer/src/_generated/cat-sections.astro',
      '/proj',
      '/proj/stargazer/Canvas.astro',
      {},
      false,
      []
    );
    expect(catOut).toContain('<iframe class="sg-cat-frame"');
    expect(catOut).toContain('/frame/auto/about');
    expect(catOut).toContain('DEFAULT PROPS');
  });

  it('generates isolated multi-item Category wrapper combining stories and zero-props', () => {
    const zp: ZeroPropComponent = {
      kind: 'auto',
      slug: 'badge',
      name: 'Badge',
      category: 'UI',
      filePath: './src/components/ui/Badge.astro',
      canvasPath: '/proj/stargazer/Canvas.astro',
    };
    const out = generateCategoryWrapperSource(
      'UI',
      [story],
      [zp],
      '/proj/.stargazer/src/_generated/cat-ui.astro',
      '/proj',
      '/proj/stargazer/Canvas.astro',
      false,
      false,
      []
    );
    expect(out).toContain('<iframe class="sg-cat-frame" src="/frame/story/ui-card"');
    expect(out).toContain('<iframe class="sg-cat-frame" src="/frame/auto/badge"');
    expect(out).toContain('sg-cat-stream');
    expect(out).toContain('darkModeJson: "false"');
  });

  it('preserves darkMode: false and injects diagnostics/ForceReveal hooks in wrappers', () => {
    const zp: ZeroPropComponent = {
      kind: 'auto',
      slug: 'modal',
      name: 'Modal',
      category: 'UI',
      filePath: './src/components/ui/Modal.astro',
      canvasPath: '/proj/stargazer/Canvas.astro',
    };
    const out = generateZeroPropWrapperSource(
      zp,
      '/proj/.stargazer/src/_generated/auto-modal.astro',
      '/proj',
      false,
      false,
      []
    );
    expect(out).toContain('define:vars={{ darkModeJson: "false" }}');
    expect(out).toContain('if (!theme || tc === false) return;');
    expect(out).toContain('sg-diagnostics');
    expect(out).toContain('sgForceReveal');
  });

  it('scaffolds clean compiling .story.astro with smart defaults for strings, numbers, arrays, unions, and lang', () => {
    const code = createScaffoldStorySource(
      {
        name: 'PlanCard',
        filePath: './src/components/PlanCard.astro',
        slug: 'plancard',
        category: 'plans',
        hasPropsDeclaration: true,
        requiredProps: [
          { name: 'lang', type: "'en' | 'pt'" },
          { name: 'title', type: 'string' },
          { name: 'price', type: 'number' },
          { name: 'items', type: 'string[]' },
          { name: 'tone', type: "'primary' | 'ghost'" },
          { name: 'plan', type: 'PlanItem' },
        ],
        isZeroProp: false,
      },
      './PlanCard.astro'
    );
    expect(code).toContain("import { Story, Variant } from 'astro-stargazer/components';");
    expect(code).toContain("const { lang = 'en' } = Astro.props as { lang?: string };");
    expect(code).toContain('lang={lang}');
    expect(code).toContain('title="Sample title"');
    expect(code).toContain('price={42}');
    expect(code).toContain('items={[]}');
    expect(code).toContain('tone="primary"');
    expect(code).toContain('plan={{} /* TODO: PlanItem */}');
  });

  it('generates per-locale and RTL wrappers only when multiple locales are configured', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sg-wrap-loc-'));
    try {
      const generatedDir = join(dir, '.stargazer/src/_generated');
      mkdirSync(generatedDir, { recursive: true });
      const registry: StargazerRegistry = {
        version: '2.0.0',
        projectTitle: 'Test',
        basePath: '/',
        isBuild: false,
        hasUserCanvas: true,
        canvases: { default: join(dir, 'stargazer/Canvas.astro') },
        defaultCanvas: 'default',
        locales: [
          { code: 'en', label: 'EN', dir: 'ltr' },
          { code: 'ar', label: 'AR', dir: 'rtl' },
        ],
        defaultLocale: 'en',
        localeProp: 'lang',
        config: {},
        stories: [
          {
            ...story,
            canvasPath: join(dir, 'stargazer/Canvas.astro'),
          },
        ],
        zeroProps: [
          {
            kind: 'auto',
            slug: 'nav',
            name: 'Navbar',
            category: 'UI',
            filePath: './src/components/Navbar.astro',
            acceptsLocaleProp: true,
            canvasPath: join(dir, 'stargazer/Canvas.astro'),
          },
          {
            kind: 'auto',
            slug: 'divider',
            name: 'Divider',
            category: 'UI',
            filePath: './src/components/Divider.astro',
            canvasPath: join(dir, 'stargazer/Canvas.astro'),
          },
        ],
        needsStory: [],
        categories: [{ slug: 'ui', name: 'UI', storyCount: 1, autoCount: 2, totalPreviewable: 3 }],
      };

      const res = generateAllWrappers(registry, generatedDir, dir, []);
      expect(res.localeStoryFrames).toHaveLength(1);
      expect(res.localeAutoFrames).toHaveLength(2);
      expect(res.localeCategoryFrames).toHaveLength(1);

      const rtlStory = readFileSync(res.localeStoryFrames[0].entry, 'utf-8');
      expect(rtlStory).toContain('lang="ar" dir="rtl"');
      expect(rtlStory).toContain('const sgLocaleProps = {"lang":"ar","dir":"rtl","locale":"ar"};');

      const rtlNav = readFileSync(res.localeAutoFrames.find((f) => f.slug === 'nav')!.entry, 'utf-8');
      expect(rtlNav).toContain('const sgDefaultProps = {"lang":"ar"};');

      const rtlDivider = readFileSync(res.localeAutoFrames.find((f) => f.slug === 'divider')!.entry, 'utf-8');
      expect(rtlDivider).toContain('lang="ar" dir="rtl"');
      expect(rtlDivider).toContain('<TargetComponent />');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
