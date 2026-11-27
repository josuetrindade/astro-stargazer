import { createRequire } from 'node:module';
import http from 'node:http';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join, extname, dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startStargazer, buildStargazer, initStargazer } from '../../dist/index.js';

const require = createRequire(process.env.PLAYWRIGHT_PACKAGE_JSON || import.meta.url);
const { chromium } = require('playwright');

const PKG_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

// Minimal valid 2x2 red PNG
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAADklEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

const tempDirs = [];

function makeTempDir(prefix) {
  const dir = join(tmpdir(), `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
  mkdirSync(dir, { recursive: true });
  tempDirs.push(dir);
  return dir;
}

function linkNodeModules(targetProjectDir, sourceNodeModulesDir) {
  const targetNm = join(targetProjectDir, 'node_modules');
  mkdirSync(targetNm, { recursive: true });
  const linkPkg = (entryName, targetPath) => {
    const dest = join(targetNm, entryName);
    if (!existsSync(dest)) {
      symlinkSync(targetPath, dest, process.platform === 'win32' ? 'junction' : 'dir');
    }
  };

  if (existsSync(sourceNodeModulesDir)) {
    for (const entry of readdirSync(sourceNodeModulesDir)) {
      if (entry === '.vite' || entry === '.cache' || entry === 'astro-stargazer') continue;
      const src = join(sourceNodeModulesDir, entry);
      try {
        if (statSync(src).isDirectory()) {
          linkPkg(entry, src);
        }
      } catch {}
    }
  }
  linkPkg('astro-stargazer', PKG_ROOT);
}

function serveStaticDir(dir, port) {
  const mimeTypes = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.webp': 'image/webp',
    '.avif': 'image/avif',
    '.woff2': 'font/woff2',
  };
  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${port}`);
    let relPath = decodeURIComponent(reqUrl.pathname).replace(/^\/+/, '');
    let filePath = join(dir, relPath);
    if (existsSync(filePath) && statSync(filePath).isDirectory()) {
      filePath = join(filePath, 'index.html');
    } else if (!existsSync(filePath) && existsSync(join(dir, relPath, 'index.html'))) {
      filePath = join(dir, relPath, 'index.html');
    } else if (!existsSync(filePath) && existsSync(filePath + '.html')) {
      filePath = filePath + '.html';
    }
    if (!existsSync(filePath) || statSync(filePath).isDirectory()) {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }
    const ext = extname(filePath);
    res.writeHead(200, { 'Content-Type': mimeTypes[ext] || 'application/octet-stream' });
    res.end(readFileSync(filePath));
  });
  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

async function openAndAudit(browser, url, checkFn) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const consoleErrors = [];
  const pageErrors = [];
  const badResponses = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(String(err)));
  page.on('response', (res) => {
    const st = res.status();
    const u = res.url();
    if (st >= 400 && !u.includes('fonts.googleapis.com') && !u.includes('fonts.gstatic.com')) {
      badResponses.push(`${st} ${u}`);
    }
  });

  try {
    const res = await page.goto(url, { waitUntil: 'networkidle' });
    if (!res || res.status() >= 400) {
      throw new Error(`Navigation failed for ${url}: status=${res?.status()}`);
    }
    await checkFn(page);
    if (consoleErrors.length || pageErrors.length || badResponses.length) {
      throw new Error(
        `Runtime errors at ${url}: console=${JSON.stringify(consoleErrors)} page=${JSON.stringify(pageErrors)} http=${JSON.stringify(badResponses)}`
      );
    }
  } finally {
    await context.close();
  }
}

const results = [];
function pass(name, detail) {
  results.push({ name, status: 'PASS', detail });
  console.log(`[PASS] ${name} — ${detail}`);
}

const CASES = {
  // ═══════════════════════════════════════════════════════════════
  // PART A1: minimal-bare (dev + init + static build verification)
  // ═══════════════════════════════════════════════════════════════
  'fixture-minimal': async (browser) => {
    const dir = makeTempDir('sg-fix-minimal');
    mkdirSync(join(dir, 'src/components/ui'), { recursive: true });
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'minimal-bare', type: 'module' }));
    writeFileSync(join(dir, 'astro.config.mjs'), `export default {};\n`);
    writeFileSync(
      join(dir, 'src/components/ui/OrphanPill.astro'),
      `---\n---\n<span class="pill">Zero-Prop Orphan</span>\n<style>.pill{display:inline-block;padding:8px 14px;background:rgb(25, 135, 84);color:#fff;}</style>`
    );
    writeFileSync(
      join(dir, 'src/components/ui/HiddenModal.astro'),
      `---\n---\n<div class="m-wrap"><div class="m-box">Modal Body</div></div>\n<style>.m-wrap{position:fixed;inset:0;opacity:0;visibility:hidden}.m-box{padding:20px;background:#222;color:#fff}</style>`
    );
    writeFileSync(
      join(dir, 'src/components/ui/AlertBox.astro'),
      `---\ninterface Props { tone: 'ok' | 'warn'; text: string }\nconst { tone, text } = Astro.props;\n---\n<div class:list={['alert', tone]} data-tone={tone}>{text}</div>\n<style>.alert{padding:12px}.ok{background:rgb(16, 120, 70);color:#fff}.warn{background:rgb(200, 110, 20);color:#000}</style>`
    );
    writeFileSync(
      join(dir, 'src/components/ui/AlertBox.story.astro'),
      `---\nimport { Story, Variant } from 'astro-stargazer/components';\nimport AlertBox from './AlertBox.astro';\nexport const stargazer = { title: 'UI / AlertBox', description: 'Alert variants' };\n---\n<Story>\n  <Variant name="Success"><AlertBox tone="ok" text="Saved" /></Variant>\n  <Variant name="Warning"><AlertBox tone="warn" text="Watch out" /></Variant>\n</Story>`
    );
    linkNodeModules(dir, join(PKG_ROOT, 'node_modules'));

    await initStargazer({ root: dir, yes: true });
    const started = await startStargazer({ root: dir, port: 4451 });
    try {
      await openAndAudit(browser, 'http://127.0.0.1:4451/', async (page) => {
        const text = await page.locator('body').innerText();
        if (!text.includes('AlertBox') || !text.includes('OrphanPill')) {
          throw new Error('Missing expected story/orphan cards on minimal index');
        }
        await page.locator('a[href="/story/ui-alertbox"]').click();
        await page.waitForLoadState('networkidle');
        const frame = page.frameLocator('#sg-frame');
        await frame.locator('[data-tone="ok"]').waitFor();
        const okBg = await frame.locator('[data-tone="ok"]').evaluate((el) => getComputedStyle(el).backgroundColor);
        if (okBg !== 'rgb(16, 120, 70)') throw new Error(`Unexpected AlertBox ok bg: ${okBg}`);

        // Switch single variant via toolbar
        await page.locator('button.sg-variant-tab', { hasText: 'Warning' }).click();
        await page.waitForTimeout(250);
        const warnVisible = await page.frameLocator('#sg-frame').locator('[data-tone="warn"]').isVisible();
        const okVisible = await page.frameLocator('#sg-frame').locator('[data-tone="ok"]').isVisible();
        if (!warnVisible || okVisible) {
          throw new Error(`Variant filter failed in dev: warnVisible=${warnVisible}, okVisible=${okVisible}`);
        }
        await page.locator('button.sg-variant-tab', { hasText: 'All (2)' }).click();
        await page.waitForTimeout(200);
        const allOkVisible = await page.frameLocator('#sg-frame').locator('[data-tone="ok"]').isVisible();
        const allWarnVisible = await page.frameLocator('#sg-frame').locator('[data-tone="warn"]').isVisible();
        if (!allOkVisible || !allWarnVisible) {
          throw new Error(`Variant reset (All) failed in dev: okVisible=${allOkVisible}, warnVisible=${allWarnVisible}`);
        }

        // Viewport switch + Dark/Light toggle
        await page.locator('#sg-vp-390').click();
        await page.waitForTimeout(150);
        const frameW = await page.locator('#sg-frame').evaluate((el) => el.style.width);
        if (frameW !== '390px') throw new Error(`Expected 390px frame width, got ${frameW}`);
        await page.locator('#sg-btn-light').click();
        await page.waitForTimeout(150);
        const htmlTheme = await page.frameLocator('#sg-frame').locator('html').getAttribute('data-theme');
        if (htmlTheme !== 'light') throw new Error(`Expected light theme inside iframe, got ${htmlTheme}`);
      });

      await openAndAudit(browser, 'http://127.0.0.1:4451/auto/orphanpill', async (page) => {
        const bg = await page.frameLocator('#sg-frame').locator('.pill').evaluate((el) => getComputedStyle(el).backgroundColor);
        if (bg !== 'rgb(25, 135, 84)') throw new Error(`Unexpected OrphanPill bg: ${bg}`);
      });

      await openAndAudit(browser, 'http://127.0.0.1:4451/auto/hiddenmodal', async (page) => {
        await page.waitForTimeout(700);
        const bannerHidden = await page.locator('#sg-diag-banner').getAttribute('hidden');
        if (bannerHidden !== null) throw new Error('Expected #sg-diag-banner to be visible on hiddenmodal');
        await page.locator('#sg-diag-banner [data-sg-reveal]').click();
        await page.waitForTimeout(300);
        const modalVisible = await page.frameLocator('#sg-frame').locator('.m-box').isVisible();
        if (!modalVisible) throw new Error('Expected Force Reveal to make .m-box visible');
      });

      await openAndAudit(browser, 'http://127.0.0.1:4451/category/ui', async (page) => {
        const count = await page.frameLocator('#sg-frame').locator('.sg-cat-item').count();
        if (count < 2) throw new Error(`Expected >= 2 category items, got ${count}`);
      });
    } finally {
      await started.server.stop();
    }

    // Static build test + serve cleanly over HTTP
    const built = await buildStargazer({ root: dir, base: '/', outDir: 'dist-stargazer' });
    const staticServer = await serveStaticDir(built.outDir, 4461);
    try {
      await openAndAudit(browser, 'http://127.0.0.1:4461/', async (page) => {
        await page.locator('a[href="/story/ui-alertbox"]').click();
        await page.waitForLoadState('networkidle');
        await page.frameLocator('#sg-frame').locator('[data-tone="ok"]').waitFor();
        await page.locator('button.sg-variant-tab', { hasText: 'Warning' }).click();
        await page.waitForTimeout(250);
        const okVisible = await page.frameLocator('#sg-frame').locator('[data-tone="ok"]').isVisible();
        const warnVisible = await page.frameLocator('#sg-frame').locator('[data-tone="warn"]').isVisible();
        if (okVisible || !warnVisible) {
          throw new Error(`Static variant filtering failed: okVisible=${okVisible}, warnVisible=${warnVisible}`);
        }
      });
      await openAndAudit(browser, 'http://127.0.0.1:4461/category/ui/', async (page) => {
        const count = await page.frameLocator('#sg-frame').locator('.sg-cat-item').count();
        if (count < 2) throw new Error(`Static category items=${count}`);
      });
    } finally {
      await new Promise((r) => staticServer.close(r));
    }
    pass('Fixture 1: minimal-bare (dev + static build)', 'Stories, variants, zero-prop orphan, category view, viewports, dark/light');
  },

  // ═══════════════════════════════════════════════════════════════
  // PART A2: class-dark-mode & multi-canvas
  // ═══════════════════════════════════════════════════════════════
  'fixture-darkclass': async (browser) => {
    const dir = makeTempDir('sg-fix-darkclass');
    mkdirSync(join(dir, 'src/components'), { recursive: true });
    mkdirSync(join(dir, 'stargazer'), { recursive: true });
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'dark-class-site', type: 'module' }));
    writeFileSync(join(dir, 'astro.config.mjs'), `export default {};\n`);
    writeFileSync(
      join(dir, 'stargazer/Canvas.astro'),
      `---\n---\n<html class="dark"><head><style>:root{--c:rgb(10,10,20)} html.light{--c:rgb(245,245,240)} body{background:var(--c)}</style></head><body><slot /></body></html>`
    );
    writeFileSync(
      join(dir, 'stargazer.config.ts'),
      `export default { canvas: './stargazer/Canvas.astro', darkMode: { method: 'class', dark: 'dark', light: 'light' } };`
    );
    writeFileSync(join(dir, 'src/components/SurfaceBox.astro'), `<div class="box">Box</div>`);
    linkNodeModules(dir, join(PKG_ROOT, 'node_modules'));

    const started = await startStargazer({ root: dir, port: 4452 });
    try {
      await openAndAudit(browser, 'http://127.0.0.1:4452/auto/surfacebox', async (page) => {
        await page.locator('#sg-btn-dark').click();
        await page.waitForTimeout(200);
        const bgDark = await page.frameLocator('#sg-frame').locator('body').evaluate((el) => getComputedStyle(el).backgroundColor);
        await page.locator('#sg-btn-light').click();
        await page.waitForTimeout(200);
        const bgLight = await page.frameLocator('#sg-frame').locator('body').evaluate((el) => getComputedStyle(el).backgroundColor);
        if (bgDark !== 'rgb(10, 10, 20)' || bgLight !== 'rgb(245, 245, 240)') {
          throw new Error(`Class dark mode toggle failed: dark=${bgDark} light=${bgLight}`);
        }
      });
    } finally {
      await started.server.stop();
    }
    pass('Fixture 2: class dark-mode canvas', 'html.dark -> rgb(10,10,20), html.light -> rgb(245,245,240)');
  },

  // ═══════════════════════════════════════════════════════════════
  // PART A3: content-collections, ImageMetadata, named slots, Needs Story
  // ═══════════════════════════════════════════════════════════════
  'fixture-content': async (browser) => {
    const dir = makeTempDir('sg-fix-content');
    mkdirSync(join(dir, 'src/components'), { recursive: true });
    mkdirSync(join(dir, 'src/content/items'), { recursive: true });
    mkdirSync(join(dir, 'src/assets'), { recursive: true });
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'content-images-site', type: 'module' }));
    writeFileSync(join(dir, 'astro.config.mjs'), `export default {};\n`);
    writeFileSync(join(dir, 'src/assets/tiny.png'), TINY_PNG);
    writeFileSync(
      join(dir, 'src/content/items/list.json'),
      JSON.stringify([{ id: 'alpha', label: 'Collection Item Alpha' }])
    );
    writeFileSync(
      join(dir, 'src/content.config.ts'),
      `import { defineCollection } from 'astro:content';\nimport { file } from 'astro/loaders';\nimport { z } from 'astro/zod';\nexport const collections = { items: defineCollection({ loader: file('src/content/items/list.json'), schema: z.object({ id: z.string(), label: z.string() }) }) };`
    );
    writeFileSync(
      join(dir, 'src/components/RichCard.astro'),
      `---\nimport { Image } from 'astro:assets';\nimport type { ImageMetadata } from 'astro';\nimport type { CollectionEntry } from 'astro:content';\ninterface Props { img: ImageMetadata; entry: CollectionEntry<'items'>; meta: Map<string, string> }\nconst { img, entry, meta } = Astro.props;\n---\n<article data-rich><h3>{entry.data.label}</h3><span>{meta.get('k')}</span><Image src={img} alt="tiny" width={2} height={2} /><slot name="icon" /></article>`
    );
    writeFileSync(
      join(dir, 'src/components/UncoveredComplex.astro'),
      `---\nimport type { ImageMetadata } from 'astro';\ninterface Props { photo: ImageMetadata }\nconst { photo } = Astro.props;\n---\n<p>{photo.src}</p>`
    );
    writeFileSync(
      join(dir, 'src/components/RichCard.story.astro'),
      `---\nimport { Story, Variant } from 'astro-stargazer/components';\nimport { getCollection } from 'astro:content';\nimport RichCard from './RichCard.astro';\nimport tinyImg from '../assets/tiny.png';\nconst entries = await getCollection('items');\nconst mapData = new Map([['k', 'MapValueOK']]);\nexport const stargazer = { title: 'Features / RichCard' };\n---\n<Story>\n  <Variant name="Real Data">\n    <RichCard img={tinyImg} entry={entries[0]} meta={mapData}><span slot="icon">ICON_SLOT_OK</span></RichCard>\n  </Variant>\n</Story>`
    );
    linkNodeModules(dir, join(PKG_ROOT, 'node_modules'));

    const started = await startStargazer({ root: dir, port: 4453 });
    try {
      await openAndAudit(browser, 'http://127.0.0.1:4453/', async (page) => {
        const bodyText = await page.locator('body').innerText();
        if (!bodyText.includes('UncoveredComplex') || !bodyText.includes('photo: ImageMetadata')) {
          throw new Error('Expected UncoveredComplex inside Needs Story section');
        }
        await page.locator('a[href$="/story/features-richcard"]').click();
        await page.waitForLoadState('networkidle');
        const frame = page.frameLocator('#sg-frame');
        await frame.locator('[data-rich]').waitFor();
        const txt = await frame.locator('[data-rich]').innerText();
        const imgW = await frame.locator('[data-rich] img').evaluate((img) => img.naturalWidth);
        if (!txt.includes('Collection Item Alpha') || !txt.includes('MapValueOK') || !txt.includes('ICON_SLOT_OK') || imgW === 0) {
          throw new Error(`RichCard verification failed: txt=${txt} imgW=${imgW}`);
        }
      });
    } finally {
      await started.server.stop();
    }
    pass('Fixture 3: content-images-slots', 'getCollection(), ImageMetadata, Map, named slot, and honest Needs Story');
  },

  // ═══════════════════════════════════════════════════════════════
  // PART A4: strict-edge-hostile (SSR + trailingSlash + hostile middleware)
  // ═══════════════════════════════════════════════════════════════
  'fixture-hostile': async (browser) => {
    const dir = makeTempDir('sg-fix-hostile');
    mkdirSync(join(dir, 'src/components'), { recursive: true });
    mkdirSync(join(dir, 'src/pages'), { recursive: true });
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'hostile-ssr' }));
    writeFileSync(
      join(dir, 'astro.config.mjs'),
      `export default { output: 'server', trailingSlash: 'always', i18n: { defaultLocale: 'en', locales: ['en'], routing: 'manual' } };`
    );
    writeFileSync(
      join(dir, 'src/middleware.ts'),
      `export const onRequest = () => new Response('Intercepted', { status: 302, headers: { Location: '/en/blocked/' } });`
    );
    writeFileSync(join(dir, 'src/components/Standalone.astro'), `<div data-ok="isolated">Isolated Clean</div>`);
    linkNodeModules(dir, join(PKG_ROOT, 'node_modules'));

    const started = await startStargazer({ root: dir, port: 4454 });
    try {
      await openAndAudit(browser, 'http://127.0.0.1:4454/auto/standalone', async (page) => {
        const txt = await page.frameLocator('#sg-frame').locator('[data-ok="isolated"]').innerText();
        if (!txt.includes('Isolated Clean')) throw new Error(`Expected Isolated Clean, got ${txt}`);
      });
    } finally {
      await started.server.stop();
    }
    pass('Fixture 4: strict-edge-hostile', 'Middleware 302 + output:server + trailingSlash:always completely bypassed');
  },

};

const CASE_ORDER = [
  'fixture-minimal',
  'fixture-darkclass',
  'fixture-content',
  'fixture-hostile',
];

const caseArg = process.argv.find((a) => a.startsWith('--case='));
if (caseArg) {
  const caseId = caseArg.slice('--case='.length);
  const runner = CASES[caseId];
  if (!runner) {
    throw new Error(`Unknown E2E case: ${caseId}`);
  }
  const browser = await chromium.launch({ headless: true });
  try {
    await runner(browser);
  } finally {
    await browser.close();
    for (const d of tempDirs) {
      try {
        rmSync(d, { recursive: true, force: true });
      } catch {}
    }
  }
} else {
  const selfPath = fileURLToPath(import.meta.url);

  for (const caseId of CASE_ORDER) {
    execFileSync(process.execPath, [selfPath, `--case=${caseId}`], { stdio: 'inherit' });
  }

  console.log(`\nE2E_TOTAL=${CASE_ORDER.length} E2E_PASSED=${CASE_ORDER.length} E2E_FAILED=0`);
}
