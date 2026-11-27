import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, dirname, basename } from 'node:path';
import type { DiscoveredStory, NormalizedLocale, StargazerRegistry, ZeroPropComponent } from '../types.js';
import type { ComponentAstAnalysis } from './ast-analyzer.js';
import { loadUserAstroConfig } from './config-loader.js';

export interface GeneratedWrappers {
  storyFrames: Map<string, string>;
  autoFrames: Map<string, string>;
  categoryFrames: Map<string, string>;
  localeStoryFrames: Array<{ locale: string; slug: string; entry: string }>;
  localeAutoFrames: Array<{ locale: string; slug: string; entry: string }>;
  localeCategoryFrames: Array<{ locale: string; slug: string; entry: string }>;
}

function toPosix(p: string): string {
  return p.replace(/\\/g, '/');
}

function relImportFromGenerated(generatedFile: string, targetAbs: string): string {
  const rel = toPosix(relative(dirname(generatedFile), targetAbs));
  return rel.startsWith('.') ? rel : './' + rel;
}

function buildFrameScripts(darkModeConfig: unknown, _isStaticBuild: boolean, locale?: NormalizedLocale): string {
  const dmJson = JSON.stringify(darkModeConfig === false ? false : darkModeConfig || {});
  const localeScript = locale
    ? `
    try {
      document.documentElement.setAttribute('lang', ${JSON.stringify(locale.code)});
      document.documentElement.setAttribute('dir', ${JSON.stringify(locale.dir)});
    } catch (e) {}`
    : '';
  const staticVariantScript = `
<script is:inline>
  (function() {
    try {
      var v = new URLSearchParams(window.location.search).get('variant');
      function applyVariantFilter(target) {
        if (!target) {
          document.documentElement.removeAttribute('data-sg-single-variant');
          document.querySelectorAll('[data-sg-variant]').forEach(function(el) {
            el.removeAttribute('hidden');
          });
          return;
        }
        document.documentElement.setAttribute('data-sg-single-variant', '1');
        document.querySelectorAll('[data-sg-variant]').forEach(function(el) {
          if (el.getAttribute('data-sg-variant') === target) {
            el.removeAttribute('hidden');
          } else {
            el.setAttribute('hidden', '');
          }
        });
      }
      if (v) {
        document.documentElement.setAttribute('data-sg-single-variant', '1');
      }
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', function() { applyVariantFilter(v); });
      } else {
        applyVariantFilter(v);
      }
      window.addEventListener('message', function(e) {
        if (e.origin !== window.location.origin) return;
        if (e.data && Object.prototype.hasOwnProperty.call(e.data, 'sgVariant')) {
          applyVariantFilter(e.data.sgVariant || '');
        }
      });
    } catch (e) {}
  })();
</script>`;

  return `<script is:inline define:vars={{ darkModeJson: ${JSON.stringify(dmJson)} }}>
  (function() {
    var tc = {};
    try { tc = JSON.parse(darkModeJson); } catch (e) {}
    window.__stargazerDarkMode = tc;
    document.documentElement.setAttribute('data-sg-preview', 'true');${localeScript}

    function applyTheme(theme) {
      if (!theme || tc === false) return;
      var targetSel = tc.target || 'html';
      var el = document.querySelector(targetSel) || document.documentElement;
      document.documentElement.setAttribute('data-theme', theme);
      var method = tc.method || 'data-theme';
      var dark = tc.dark || 'dark';
      var light = tc.light || 'light';
      var val = theme === 'dark' ? dark : light;
      var other = theme === 'dark' ? light : dark;
      if (method === 'class') {
        el.classList.remove(other);
        el.classList.add(val);
      } else if (method === 'attribute') {
        el.setAttribute(tc.attribute || 'color-scheme', val);
      } else {
        el.setAttribute('data-theme', val);
      }
    }

    try {
      if (tc !== false) {
        var saved = localStorage.getItem('sg-theme');
        if (!saved) {
          saved = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
        }
        applyTheme(saved);
      }
    } catch (e) {}

    var _forcedReveal = false;
    function setForceReveal(active) {
      _forcedReveal = Boolean(active);
      var styleId = 'sg-force-reveal-style';
      var existing = document.getElementById(styleId);
      if (_forcedReveal) {
        if (!existing) {
          var st = document.createElement('style');
          st.id = styleId;
          st.textContent =
            '[data-sg-preview] body *:not(script):not(style):not(link):not(meta):not(template):not(noscript):not([data-sg-variant][hidden]) { opacity: 1 !important; visibility: visible !important; } ' +
            '[data-sg-preview] [hidden]:not([data-sg-variant]) { display: block !important; }';
          document.head.appendChild(st);
        }
        if (document.body) {
          var els = document.body.querySelectorAll('*');
          for (var i = 0; i < els.length; i++) {
            var el = els[i];
            if (el.closest('[data-sg-variant][hidden]')) continue;
            var tag = el.tagName;
            if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'LINK' || tag === 'META') continue;
            var cs = getComputedStyle(el);
            if (cs.display === 'none') {
              if (!el.hasAttribute('data-sg-orig-display')) {
                el.setAttribute('data-sg-orig-display', el.style.display || '');
              }
              el.style.display = 'block';
            }
            var r = el.getBoundingClientRect();
            if (r.width > 0 && (r.right <= 0 || r.left >= window.innerWidth)) {
              if (!el.hasAttribute('data-sg-orig-transform')) {
                el.setAttribute('data-sg-orig-transform', el.style.transform || '');
              }
              el.style.transform = 'none';
            }
          }
        }
      } else {
        if (existing) existing.remove();
        if (document.body) {
          document.body.querySelectorAll('[data-sg-orig-display]').forEach(function(el) {
            el.style.display = el.getAttribute('data-sg-orig-display') || '';
            el.removeAttribute('data-sg-orig-display');
          });
          document.body.querySelectorAll('[data-sg-orig-transform]').forEach(function(el) {
            el.style.transform = el.getAttribute('data-sg-orig-transform') || '';
            el.removeAttribute('data-sg-orig-transform');
          });
        }
      }
      runDiagnostics();
      reportHeight();
    }

    function runDiagnostics() {
      if (!document.body) return;
      var hasVisible = false;
      var hiddenCount = 0;
      var offscreenCount = 0;
      var vw = window.innerWidth || 1280;
      var SKIP_TAGS = { SCRIPT: 1, STYLE: 1, LINK: 1, META: 1, TEMPLATE: 1, NOSCRIPT: 1, TITLE: 1, 'VITE-ERROR-OVERLAY': 1 };

      function walkDiag(parentEl) {
        var children = parentEl.children;
        for (var i = 0; i < children.length; i++) {
          var el = children[i];
          var tag = el.tagName;
          if (SKIP_TAGS[tag] || el.id === 'sg-force-reveal-style') continue;
          if (el.hasAttribute('data-sg-variant') && el.hasAttribute('hidden')) continue;

          var cs = getComputedStyle(el);
          var r = el.getBoundingClientRect();
          if (r.width <= 2 && r.height <= 2 && cs.overflow === 'hidden') continue; // sr-only

          var isHidden =
            cs.display === 'none' ||
            cs.visibility === 'hidden' ||
            parseFloat(cs.opacity || '1') === 0 ||
            el.hasAttribute('hidden');
          if (isHidden) {
            hiddenCount++;
            continue; // Do not descend into visually hidden subtrees
          }

          if (r.width > 2 && r.height > 2) {
            if (r.right <= 0 || r.left >= vw) {
              offscreenCount++;
            } else {
              hasVisible = true;
            }
          }
          walkDiag(el);
        }
      }

      walkDiag(document.body);

      var empty = !hasVisible;
      var reasons = [];
      if (empty) {
        if (hiddenCount > 0) reasons.push('Hidden by opacity: 0 / display: none / visibility: hidden (modal, overlay, or scroll trigger)');
        if (offscreenCount > 0) reasons.push('Starts offscreen (animation offset)');
        if (reasons.length === 0) reasons.push('Rendered 0px visible content');
      }
      parent.postMessage({ type: 'sg-diagnostics', empty: empty, hiddenCount: hiddenCount, reasons: reasons }, window.location.origin);
    }

    window.addEventListener('message', function(e) {
      if (e.origin !== window.location.origin) return;
      if (e.data && e.data.sgTheme && tc !== false) {
        applyTheme(e.data.sgTheme);
        try { localStorage.setItem('sg-theme', e.data.sgTheme); } catch (err) {}
      }
      if (e.data && Object.prototype.hasOwnProperty.call(e.data, 'sgForceReveal')) {
        setForceReveal(Boolean(e.data.sgForceReveal));
      }
    });

    function reportHeight() {
      var h = Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0);
      if (h > 40) parent.postMessage({ type: 'sg-resize', height: h }, window.location.origin);
    }
    var resizeTimer = 0;
    if (typeof ResizeObserver !== 'undefined') {
      try {
        var ro = new ResizeObserver(function() {
          clearTimeout(resizeTimer);
          resizeTimer = setTimeout(reportHeight, 80);
        });
        ro.observe(document.documentElement);
      } catch (e) {}
    }
    window.addEventListener('load', function() {
      reportHeight();
      runDiagnostics();
      setTimeout(function() {
        reportHeight();
        runDiagnostics();
      }, 500);
    });
  })();
</script>${staticVariantScript}`;
}

export function generateStoryWrapperSource(
  story: DiscoveredStory,
  wrapperFilePath: string,
  projectRoot: string,
  darkModeConfig: unknown,
  isStaticBuild: boolean,
  fontCssVariables: string[],
  locale?: NormalizedLocale,
  localeProp = 'lang'
): string {
  const storyAbs = join(projectRoot, story.filePath.replace(/^\.\//, ''));
  const canvasAbs = story.canvasPath!;
  const useBuiltinCanvas = canvasAbs.includes('stargazer-default.astro');

  const canvasImport = relImportFromGenerated(wrapperFilePath, canvasAbs);
  const storyImport = relImportFromGenerated(wrapperFilePath, storyAbs);
  const needsHeadFonts = useBuiltinCanvas && fontCssVariables.length > 0;

  const fontTags = needsHeadFonts
    ? fontCssVariables.map((v) => `    <Font cssVariable=${JSON.stringify(v)} />`).join('\n')
    : '';
  const canvasLocaleAttrs = locale
    ? ` lang=${JSON.stringify(locale.code)} dir=${JSON.stringify(locale.dir)}`
    : '';

  let localePropsDecl = '';
  let storyTag = '<StoryContent />';
  if (locale) {
    const localeObj: Record<string, string> = {
      [localeProp]: locale.code,
      dir: locale.dir,
    };
    if (localeProp !== 'locale') {
      localeObj.locale = locale.code;
    }
    localePropsDecl = `const sgLocaleProps = ${JSON.stringify(localeObj)};\n`;
    storyTag = '<StoryContent {...sgLocaleProps} />';
  }

  return `---
// Auto-generated by Stargazer v2 — DO NOT EDIT
export const prerender = true;

${needsHeadFonts ? `import { Font } from 'astro:assets';\n` : ''}import Canvas from '${canvasImport}';
import StoryContent from '${storyImport}';
${localePropsDecl}---

<Canvas
  title=${JSON.stringify(story.title)}
  bodyClass=${JSON.stringify(story.bodyClass || '')}
  layout=${JSON.stringify(story.layout || 'padded')}${canvasLocaleAttrs}
>
${needsHeadFonts ? `  <Fragment slot="head">\n${fontTags}\n  </Fragment>\n` : ''}  ${storyTag}
</Canvas>
${buildFrameScripts(darkModeConfig, isStaticBuild, locale)}
`;
}

export function generateZeroPropWrapperSource(
  comp: ZeroPropComponent,
  wrapperFilePath: string,
  projectRoot: string,
  darkModeConfig: unknown,
  isStaticBuild: boolean,
  fontCssVariables: string[],
  locale?: NormalizedLocale,
  localeProp = 'lang'
): string {
  const compAbs = join(projectRoot, comp.filePath.replace(/^\.\//, ''));
  const canvasAbs = comp.canvasPath!;
  const useBuiltinCanvas = canvasAbs.includes('stargazer-default.astro');

  const canvasImport = relImportFromGenerated(wrapperFilePath, canvasAbs);
  const compImport = relImportFromGenerated(wrapperFilePath, compAbs);
  const needsHeadFonts = useBuiltinCanvas && fontCssVariables.length > 0;

  const fontTags = needsHeadFonts
    ? fontCssVariables.map((v) => `    <Font cssVariable=${JSON.stringify(v)} />`).join('\n')
    : '';
  const mergedDefaults: Record<string, unknown> = comp.defaultProps ? { ...comp.defaultProps } : {};
  if (
    locale &&
    (comp.acceptsLocaleProp || Object.prototype.hasOwnProperty.call(mergedDefaults, localeProp))
  ) {
    mergedDefaults[localeProp] = locale.code;
  }
  const hasDefaultProps = Object.keys(mergedDefaults).length > 0;
  const propsDecl = hasDefaultProps
    ? `const sgDefaultProps = ${JSON.stringify(mergedDefaults)};\n`
    : '';
  const compTag = hasDefaultProps ? '<TargetComponent {...sgDefaultProps} />' : '<TargetComponent />';
  const canvasLocaleAttrs = locale
    ? ` lang=${JSON.stringify(locale.code)} dir=${JSON.stringify(locale.dir)}`
    : '';

  return `---
// Auto-generated Zero-Prop Wrapper by Stargazer v2 — DO NOT EDIT
export const prerender = true;

${needsHeadFonts ? `import { Font } from 'astro:assets';\n` : ''}import Canvas from '${canvasImport}';
import TargetComponent from '${compImport}';
${propsDecl}---

<Canvas title=${JSON.stringify(`${comp.category} / ${comp.name}`)} layout="padded"${canvasLocaleAttrs}>
${needsHeadFonts ? `  <Fragment slot="head">\n${fontTags}\n  </Fragment>\n` : ''}  ${compTag}
</Canvas>
${buildFrameScripts(darkModeConfig, isStaticBuild, locale)}
`;
}

export function generateCategoryWrapperSource(
  categoryName: string,
  stories: DiscoveredStory[],
  zeroProps: ZeroPropComponent[],
  _wrapperFilePath: string,
  _projectRoot: string,
  _defaultCanvasAbs: string,
  darkModeConfig: unknown,
  _isStaticBuild: boolean,
  _fontCssVariables: string[],
  locale?: NormalizedLocale,
  _localeProp = 'lang',
  basePath = '/',
  isDefaultLocale = true
): string {
  const basePrefix = basePath === '/' ? '' : basePath.replace(/\/+$/, '');
  const framePrefix = !isDefaultLocale && locale ? `${basePrefix}/frame/locale/${locale.code}` : `${basePrefix}/frame`;
  const dmJson = JSON.stringify(darkModeConfig === false ? false : darkModeConfig || {});
  const langParam = !isDefaultLocale && locale ? `?lang=${encodeURIComponent(locale.code)}` : '';

  const blocks: string[] = [];

  for (const s of stories) {
    const pageUrl = `${basePrefix}/story/${s.slug}${langParam}`;
    const frameSrc = `${framePrefix}/story/${s.slug}`;
    blocks.push(`
  <section class="sg-cat-item" data-slug="${s.slug}">
    <div class="sg-cat-label">
      <span class="sg-cat-dot"></span>
      <a href="${pageUrl}" target="_top" class="sg-cat-link">${s.name}</a>
      <span class="sg-cat-tag">STORY</span>
    </div>
    <iframe class="sg-cat-frame" src="${frameSrc}" data-base-src="${frameSrc}" title=${JSON.stringify(s.name)} loading="lazy"></iframe>
  </section>`);
  }

  for (const z of zeroProps) {
    const pageUrl = `${basePrefix}/auto/${z.slug}${langParam}`;
    const frameSrc = `${framePrefix}/auto/${z.slug}`;
    const tag = z.syntheticProps ? 'PREVIEW' : z.defaultProps ? 'DEFAULT PROPS' : 'ZERO-PROP';
    blocks.push(`
  <section class="sg-cat-item" data-slug="${z.slug}">
    <div class="sg-cat-label">
      <span class="sg-cat-dot"></span>
      <a href="${pageUrl}" target="_top" class="sg-cat-link">${z.name}</a>
      <span class="sg-cat-tag">${tag}</span>
    </div>
    <iframe class="sg-cat-frame" src="${frameSrc}" data-base-src="${frameSrc}" title=${JSON.stringify(z.name)} loading="lazy"></iframe>
  </section>`);
  }

  return `---
// Auto-generated Category Wrapper by Stargazer v2 — DO NOT EDIT
export const prerender = true;
---

<!doctype html>
<html lang=${JSON.stringify(locale?.code || 'en')} dir=${JSON.stringify(locale?.dir || 'ltr')} data-theme="dark">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${categoryName}</title>
    <style>
      :root {
        --sg-cat-bg: #0b0b18;
        --sg-cat-card-bg: #0f0f20;
        --sg-cat-border: rgba(221, 241, 96, 0.16);
        --sg-cat-text: #ddf160;
      }
      html[data-theme="light"] {
        --sg-cat-bg: #e8e7e1;
        --sg-cat-card-bg: #f6f5f1;
        --sg-cat-border: rgba(0, 0, 0, 0.12);
        --sg-cat-text: #464f00;
      }
      *, *::before, *::after { box-sizing: border-box; }
      html, body {
        margin: 0;
        padding: 0;
        background: var(--sg-cat-bg);
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      }
      .sg-cat-stream {
        display: flex;
        flex-direction: column;
        gap: 1.75rem;
        padding: 1.5rem 1.25rem 4rem;
      }
      .sg-cat-item {
        border: 1px solid var(--sg-cat-border);
        border-radius: 10px;
        overflow: hidden;
        background: var(--sg-cat-card-bg);
        box-shadow: 0 8px 28px rgba(0, 0, 0, 0.22);
      }
      .sg-cat-label {
        display: flex;
        align-items: center;
        gap: 0.6rem;
        padding: 0.55rem 1rem;
        font-size: 12px;
        font-weight: 700;
        letter-spacing: 0.05em;
        color: var(--sg-cat-text);
        border-bottom: 1px solid var(--sg-cat-border);
      }
      .sg-cat-link {
        color: inherit;
        text-decoration: none;
      }
      .sg-cat-link:hover { text-decoration: underline; }
      .sg-cat-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--sg-cat-text); flex-shrink: 0; }
      .sg-cat-tag {
        margin-left: auto;
        font-size: 10px;
        opacity: 0.8;
        padding: 1px 6px;
        border-radius: 3px;
        border: 1px solid var(--sg-cat-border);
      }
      .sg-cat-frame {
        display: block;
        width: 100%;
        height: 360px;
        border: none;
        background: transparent;
      }
    </style>
  </head>
  <body>
    <div class="sg-cat-stream">
${blocks.join('\n')}
    </div>
    <script is:inline define:vars={{ darkModeJson: ${JSON.stringify(dmJson)} }}>
      (function () {
        var tc = {};
        try { tc = JSON.parse(darkModeJson); } catch (e) {}
        var curTheme = 'dark';
        var curReveal = false;
        try {
          curTheme = localStorage.getItem('sg-theme') || 'dark';
        } catch (e) {}
        if (tc !== false) {
          document.documentElement.setAttribute('data-theme', curTheme);
        }

        function broadcast(msg) {
          document.querySelectorAll('.sg-cat-frame').forEach(function (fr) {
            if (fr.contentWindow) {
              fr.contentWindow.postMessage(msg, window.location.origin);
            }
          });
        }

        function syncChildFrame(fr) {
          if (!fr || !fr.contentWindow) return;
          if (tc !== false) {
            fr.contentWindow.postMessage({ sgDarkModeConfig: tc, sgTheme: curTheme }, window.location.origin);
          }
          if (curReveal) {
            fr.contentWindow.postMessage({ sgForceReveal: true }, window.location.origin);
          }
        }

        document.querySelectorAll('.sg-cat-frame').forEach(function (fr) {
          fr.addEventListener('load', function () {
            syncChildFrame(fr);
          });
        });

        var hiddenByFrame = new WeakMap();
        var frameList = Array.from(document.querySelectorAll('.sg-cat-frame'));
        function reportAggregateDiagnostics() {
          var totalHidden = 0;
          frameList.forEach(function (fr) {
            totalHidden += hiddenByFrame.get(fr) || 0;
          });
          parent.postMessage(
            { type: 'sg-diagnostics', empty: false, hiddenCount: totalHidden, reasons: [] },
            window.location.origin
          );
        }

        window.addEventListener('message', function (e) {
          if (e.origin !== window.location.origin || !e.data) return;
          if (e.data.type === 'sg-resize' && typeof e.data.height === 'number') {
            var target = frameList.find(function (fr) { return fr.contentWindow === e.source; });
            if (target) {
              var h = Math.max(140, Math.min(Math.ceil(e.data.height), 1400));
              target.style.height = h + 'px';
            }
          } else if (e.data.type === 'sg-diagnostics') {
            var srcFrame = frameList.find(function (fr) { return fr.contentWindow === e.source; });
            if (srcFrame) {
              hiddenByFrame.set(srcFrame, Number(e.data.hiddenCount || 0));
              reportAggregateDiagnostics();
            }
          } else if (e.data.sgTheme && tc !== false) {
            curTheme = e.data.sgTheme;
            document.documentElement.setAttribute('data-theme', curTheme);
            broadcast({ sgTheme: curTheme });
          } else if (Object.prototype.hasOwnProperty.call(e.data, 'sgForceReveal')) {
            curReveal = Boolean(e.data.sgForceReveal);
            broadcast({ sgForceReveal: curReveal });
          }
        });
      })();
    </script>
  </body>
</html>
`;
}

export function generateAllWrappers(
  registry: StargazerRegistry,
  generatedDir: string,
  projectRoot: string,
  fontCssVariables: string[]
): GeneratedWrappers {
  if (existsSync(generatedDir)) {
    rmSync(generatedDir, { recursive: true, force: true });
  }
  mkdirSync(generatedDir, { recursive: true });

  const storyFrames = new Map<string, string>();
  const autoFrames = new Map<string, string>();
  const categoryFrames = new Map<string, string>();
  const localeStoryFrames: Array<{ locale: string; slug: string; entry: string }> = [];
  const localeAutoFrames: Array<{ locale: string; slug: string; entry: string }> = [];
  const localeCategoryFrames: Array<{ locale: string; slug: string; entry: string }> = [];

  const locales = Array.isArray(registry.locales) ? registry.locales : [];
  const localeProp = registry.localeProp || 'lang';
  const defaultLocaleObj = locales.find((l) => l.code === registry.defaultLocale) || locales[0];
  const defaultCanvasAbs = registry.canvases[registry.defaultCanvas] || registry.canvases['__sg_builtin'];

  for (const s of registry.stories) {
    const outPath = join(generatedDir, `story-${s.slug}.astro`);
    const code = generateStoryWrapperSource(
      s,
      outPath,
      projectRoot,
      registry.config.darkMode,
      registry.isBuild,
      fontCssVariables,
      defaultLocaleObj,
      localeProp
    );
    writeFileSync(outPath, code, 'utf-8');
    storyFrames.set(s.slug, toPosix(outPath));
  }

  for (const z of registry.zeroProps) {
    const outPath = join(generatedDir, `auto-${z.slug}.astro`);
    const code = generateZeroPropWrapperSource(
      z,
      outPath,
      projectRoot,
      registry.config.darkMode,
      registry.isBuild,
      fontCssVariables,
      defaultLocaleObj,
      localeProp
    );
    writeFileSync(outPath, code, 'utf-8');
    autoFrames.set(z.slug, toPosix(outPath));
  }

  for (const cat of registry.categories) {
    const catStories = registry.stories.filter((s) => s.category === cat.name);
    const catZero = registry.zeroProps.filter((z) => z.category === cat.name);
    const outPath = join(generatedDir, `cat-${cat.slug}.astro`);
    const code = generateCategoryWrapperSource(
      cat.name,
      catStories,
      catZero,
      outPath,
      projectRoot,
      defaultCanvasAbs,
      registry.config.darkMode,
      registry.isBuild,
      fontCssVariables,
      defaultLocaleObj,
      localeProp,
      registry.basePath,
      true
    );
    writeFileSync(outPath, code, 'utf-8');
    categoryFrames.set(cat.slug, toPosix(outPath));
  }

  if (locales.length > 1) {
    for (const loc of locales) {
      if (loc.code === defaultLocaleObj?.code) continue;
      const locDir = join(generatedDir, 'locales', loc.code);
      mkdirSync(locDir, { recursive: true });

      for (const s of registry.stories) {
        const outPath = join(locDir, `story-${s.slug}.astro`);
        const code = generateStoryWrapperSource(
          s,
          outPath,
          projectRoot,
          registry.config.darkMode,
          registry.isBuild,
          fontCssVariables,
          loc,
          localeProp
        );
        writeFileSync(outPath, code, 'utf-8');
        localeStoryFrames.push({ locale: loc.code, slug: s.slug, entry: toPosix(outPath) });
      }

      for (const z of registry.zeroProps) {
        const outPath = join(locDir, `auto-${z.slug}.astro`);
        const code = generateZeroPropWrapperSource(
          z,
          outPath,
          projectRoot,
          registry.config.darkMode,
          registry.isBuild,
          fontCssVariables,
          loc,
          localeProp
        );
        writeFileSync(outPath, code, 'utf-8');
        localeAutoFrames.push({ locale: loc.code, slug: z.slug, entry: toPosix(outPath) });
      }

      for (const cat of registry.categories) {
        const catStories = registry.stories.filter((s) => s.category === cat.name);
        const catZero = registry.zeroProps.filter((z) => z.category === cat.name);
        const outPath = join(locDir, `cat-${cat.slug}.astro`);
        const code = generateCategoryWrapperSource(
          cat.name,
          catStories,
          catZero,
          outPath,
          projectRoot,
          defaultCanvasAbs,
          registry.config.darkMode,
          registry.isBuild,
          fontCssVariables,
          loc,
          localeProp,
          registry.basePath,
          false
        );
        writeFileSync(outPath, code, 'utf-8');
        localeCategoryFrames.push({ locale: loc.code, slug: cat.slug, entry: toPosix(outPath) });
      }
    }
  }

  return {
    storyFrames,
    autoFrames,
    categoryFrames,
    localeStoryFrames,
    localeAutoFrames,
    localeCategoryFrames,
  };
}

export function createScaffoldStorySource(analysis: ComponentAstAnalysis, relCompImport: string): string {
  const needsLang = analysis.requiredProps.some((p) => p.name === 'lang');
  const propAssignments =
    analysis.requiredProps.length > 0
      ? ' ' +
        analysis.requiredProps
          .map((p) => {
            if (p.name === 'lang') return `lang={lang}`;
            const t = p.type.trim();
            const unionParts = t
              .split('|')
              .map((s) => s.trim())
              .filter(Boolean);
            if (
              unionParts.length > 0 &&
              unionParts.every((u) => /^'[^']*'$/.test(u) || /^"[^"]*"$/.test(u))
            ) {
              return `${p.name}=${JSON.stringify(unionParts[0].slice(1, -1))}`;
            }
            if (t === 'string') return `${p.name}="Sample ${p.name}"`;
            if (t === 'number') return `${p.name}={42}`;
            if (t === 'boolean') return `${p.name}={true}`;
            if (/\[\]$/.test(t) || /^Array<.+>$/.test(t)) return `${p.name}={[]}`;
            return `${p.name}={{} /* TODO: ${p.type} */}`;
          })
          .join(' ')
      : '';

  const langDecl = needsLang ? `\nconst { lang = 'en' } = Astro.props as { lang?: string };\n` : '';

  return `---
import { Story, Variant } from 'astro-stargazer/components';
import ${analysis.name} from '${relCompImport}';

export const stargazer = {
  title: '${analysis.category} / ${analysis.name}',
};
${langDecl}---

<Story>
  <Variant name="Default">
    <${analysis.name}${propAssignments} />
  </Variant>
</Story>
`;
}

function walkCssFiles(dir: string, projectRoot: string, out: string[]) {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir)) {
    if (entry.startsWith('.')) continue;
    const full = join(dir, entry);
    try {
      const st = statSync(full);
      if (st.isDirectory()) {
        walkCssFiles(full, projectRoot, out);
      } else if (entry.endsWith('.css') || entry.endsWith('.scss')) {
        const rel = toPosix(relative(projectRoot, full));
        out.push(`/${rel}`);
      }
    } catch { }
  }
}

export async function detectProjectCssAndFonts(projectRoot: string): Promise<{
  srcCssImports: string[];
  publicCssPaths: string[];
  fontCssVariables: string[];
}> {
  const rawCss: string[] = [];
  const publicCssPaths: string[] = [];
  const fontCssVariables: string[] = [];

  for (const dir of ['src/styles', 'src/css']) {
    walkCssFiles(join(projectRoot, dir), projectRoot, rawCss);
  }

  const baseRe = /(?:^|\/)(reset|tokens|base|global|style)\.(?:css|scss)$/i;
  rawCss.sort((a, b) => {
    const aBase = baseRe.test(a) ? 0 : 1;
    const bBase = baseRe.test(b) ? 0 : 1;
    if (aBase !== bBase) return aBase - bBase;
    return a.localeCompare(b);
  });

  const pubDir = join(projectRoot, 'public');
  if (existsSync(pubDir)) {
    for (const f of readdirSync(pubDir)) {
      if (f.endsWith('.css')) {
        publicCssPaths.push(`/${f}`);
      }
    }
  }

  try {
    const userAstroCfg = await loadUserAstroConfig(projectRoot);
    if (Array.isArray(userAstroCfg.fonts)) {
      for (const f of userAstroCfg.fonts) {
        if (typeof f?.cssVariable === 'string' && f.cssVariable.startsWith('--')) {
          fontCssVariables.push(f.cssVariable);
        }
      }
    }
  } catch { }

  return {
    srcCssImports: rawCss.slice(0, 20),
    publicCssPaths: publicCssPaths.slice(0, 6),
    fontCssVariables,
  };
}
