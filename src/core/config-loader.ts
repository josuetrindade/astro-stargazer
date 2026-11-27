import { existsSync, mkdirSync, rmSync, writeFileSync, symlinkSync, lstatSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, dirname, resolve, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { AstroInlineConfig, AstroIntegration } from 'astro';
import type {
  CategorySummary,
  LocaleOption,
  NormalizedLocale,
  StargazerConfig,
  StargazerRegistry,
} from '../types.js';
import { analyzeProjectComponents, slugify } from './ast-analyzer.js';
import { discoverStories } from './story-scanner.js';
import { generateAllWrappers } from './wrapper-generator.js';
import { createStargazerInternalIntegration } from './stargazer-integration.js';

const RTL_BASE_LANGS = new Set(['ar', 'he', 'fa', 'ur', 'iw', 'ps', 'yi']);

export function normalizeLocalesConfig(raw?: StargazerConfig['locales']): {
  locales: NormalizedLocale[];
  defaultLocale?: string;
  localeProp: string;
} {
  if (!raw) return { locales: [], localeProp: 'lang' };
  const items = Array.isArray(raw) ? raw : Array.isArray(raw.list) ? raw.list : [];
  const requestedDefault = !Array.isArray(raw) && typeof raw.default === 'string' ? raw.default.trim() : undefined;
  const localeProp =
    !Array.isArray(raw) && typeof raw.prop === 'string' && raw.prop.trim() ? raw.prop.trim() : 'lang';

  const seen = new Set<string>();
  const locales: NormalizedLocale[] = [];

  for (const item of items) {
    const rawCode = typeof item === 'string' ? item : item?.code;
    if (typeof rawCode !== 'string') continue;
    const code = rawCode.trim();
    if (!code || !/^[A-Za-z0-9_-]+$/.test(code) || seen.has(code)) continue;
    seen.add(code);

    const opt: LocaleOption | undefined = typeof item === 'string' ? undefined : item;
    const baseLang = code.toLowerCase().split(/[-_]/)[0];
    const dir: 'ltr' | 'rtl' =
      opt?.dir === 'rtl' || opt?.dir === 'ltr'
        ? opt.dir
        : RTL_BASE_LANGS.has(baseLang)
          ? 'rtl'
          : 'ltr';
    const label =
      typeof opt?.label === 'string' && opt.label.trim() ? opt.label.trim() : code.toUpperCase();
    locales.push({ code, label, dir });
  }

  const defaultLocale =
    requestedDefault && locales.some((l) => l.code === requestedDefault)
      ? requestedDefault
      : locales[0]?.code;

  return { locales, defaultLocale, localeProp };
}

export async function loadProjectModule<T = any>(projectRoot: string, specifier: string): Promise<T> {
  try {
    const req = createRequire(join(resolve(projectRoot), 'package.json'));
    const resolvedPath = req.resolve(specifier);
    const fileUrl = pathToFileURL(resolvedPath).href;
    return (await import(fileUrl)) as T;
  } catch {
    return (await import(specifier)) as T;
  }
}

export interface LoadConfigOptions {
  projectRoot: string;
  mode: 'dev' | 'build';
  baseOverride?: string;
  outDirOverride?: string;
  portOverride?: number;
  hostOverride?: string | boolean;
}

export interface PreparedStargazer {
  projectRoot: string;
  outDir: string;
  basePath: string;
  registry: StargazerRegistry;
  inlineConfig: AstroInlineConfig;
}

function normalizePosix(p: string): string {
  return p.replace(/\\/g, '/');
}

export function normalizeBasePath(input: string | undefined, _mode: 'dev' | 'build' = 'dev'): string {
  const raw = (input ?? '/').trim();
  if (!raw || raw === '/') return '/';
  const withLead = raw.startsWith('/') ? raw : '/' + raw;
  return withLead.replace(/\/+$/, '') || '/';
}

function findFirstExisting(root: string, candidates: string[]): string | null {
  for (const rel of candidates) {
    const abs = join(root, rel);
    if (existsSync(abs)) return abs;
  }
  return null;
}

export async function loadUserStargazerConfig(projectRoot: string): Promise<StargazerConfig> {
  const cfgPath = findFirstExisting(projectRoot, [
    'stargazer.config.ts',
    'stargazer.config.mts',
    'stargazer.config.mjs',
    'stargazer.config.js',
  ]);
  if (!cfgPath) return {};
  try {
    const { loadConfigFromFile } = await loadProjectModule(projectRoot, 'vite');
    const loaded = await loadConfigFromFile({ command: 'serve', mode: 'development' }, cfgPath);
    const mod = loaded?.config as { default?: StargazerConfig } | StargazerConfig | undefined;
    if (mod && 'default' in mod && mod.default && typeof mod.default === 'object') {
      return mod.default;
    }
    if (mod && typeof mod === 'object') {
      return mod as StargazerConfig;
    }
  } catch (err) {
    console.warn(
      `[stargazer] Failed to load ${cfgPath}: ${err instanceof Error ? err.message : String(err)}`
    );
  }
  return {};
}

export async function loadUserAstroConfig(projectRoot: string): Promise<Record<string, any>> {
  const cfgPath = findFirstExisting(projectRoot, [
    'astro.config.mjs',
    'astro.config.ts',
    'astro.config.mts',
    'astro.config.js',
    'astro.config.cjs',
  ]);
  if (!cfgPath) return {};
  try {
    const { loadConfigFromFile } = await loadProjectModule(projectRoot, 'vite');
    const loaded = await loadConfigFromFile({ command: 'serve', mode: 'development' }, cfgPath);
    const mod = loaded?.config as { default?: Record<string, any> } | Record<string, any> | undefined;
    if (mod && 'default' in mod && mod.default && typeof mod.default === 'object') {
      return mod.default;
    }
    if (mod && typeof mod === 'object') {
      return mod;
    }
  } catch {
    // Keep going with safe defaults if user config has runtime-only imports
  }
  return {};
}

export function sanitizeUserIntegrations(integrations: unknown): AstroIntegration[] {
  if (!Array.isArray(integrations)) return [];
  const BLOCKED_RE =
    /sitemap|robots|compress|stargazer|cloudflare|vercel|netlify|deno|node|partytown|sentry|pwa|astro-check/i;
  const kept: AstroIntegration[] = [];
  for (const item of integrations) {
    if (!item || typeof item !== 'object') continue;
    const name = typeof (item as { name?: unknown }).name === 'string' ? (item as { name: string }).name : '';
    if (BLOCKED_RE.test(name)) continue;
    kept.push(item as AstroIntegration);
  }
  return kept;
}

export function sanitizeImageConfig(imageCfg: any): Record<string, any> | undefined {
  if (!imageCfg || typeof imageCfg !== 'object') return undefined;
  const copy: Record<string, any> = { ...imageCfg };
  if (copy.service && typeof copy.service === 'object') {
    const svc = { ...copy.service };
    if (typeof svc.entrypoint === 'string' && /cloudflare|vercel|netlify/i.test(svc.entrypoint)) {
      delete svc.entrypoint;
    }
    if ('build' in svc || 'runtime' in svc) {
      delete copy.service;
    } else {
      copy.service = svc;
    }
  }
  return copy;
}

function ensureContentBridge(projectRoot: string, userSrcRel: string, sandboxSrcDir: string) {
  const absUserSrc = resolve(projectRoot, userSrcRel);

  // 1. Junction/symlink `src/content` if present
  const userContentDir = join(absUserSrc, 'content');
  const sandboxContentDir = join(sandboxSrcDir, 'content');
  if (existsSync(userContentDir)) {
    try {
      if (existsSync(sandboxContentDir)) {
        const st = lstatSync(sandboxContentDir);
        if (!st.isSymbolicLink()) {
          rmSync(sandboxContentDir, { recursive: true, force: true });
        }
      }
      if (!existsSync(sandboxContentDir)) {
        const type = process.platform === 'win32' ? 'junction' : 'dir';
        symlinkSync(userContentDir, sandboxContentDir, type);
      }
    } catch { }
  }

  // 2. Re-export user's `src/content.config.{ts,mts,mjs,js}` when present
  const contentCfgAbs = findFirstExisting(absUserSrc, [
    'content.config.ts',
    'content.config.mts',
    'content.config.mjs',
    'content.config.js',
  ]);
  const sandboxContentCfg = join(sandboxSrcDir, 'content.config.ts');
  if (contentCfgAbs) {
    const relImport = normalizePosix(relative(sandboxSrcDir, contentCfgAbs));
    const importPath = relImport.startsWith('.') ? relImport : './' + relImport;
    writeFileSync(
      sandboxContentCfg,
      `// Auto-generated Content Collections bridge by Stargazer\nexport * from ${JSON.stringify(importPath)};\n`,
      'utf-8'
    );
  } else if (existsSync(sandboxContentCfg)) {
    rmSync(sandboxContentCfg, { force: true });
  }
}

function resolveCanvases(
  projectRoot: string,
  sgConfig: StargazerConfig,
  builtinCanvasPath: string
): { canvases: Record<string, string>; defaultCanvas: string; hasUserCanvas: boolean } {
  const canvases: Record<string, string> = {};
  let hasUserCanvas = false;

  if (sgConfig.canvases && typeof sgConfig.canvases === 'object') {
    for (const [k, p] of Object.entries(sgConfig.canvases)) {
      const abs = resolve(projectRoot, p.replace(/^\//, ''));
      if (existsSync(abs)) {
        canvases[k] = normalizePosix(abs);
        hasUserCanvas = true;
      }
    }
  }

  const explicitDefault = sgConfig.canvas
    ? resolve(projectRoot, sgConfig.canvas.replace(/^\//, ''))
    : resolve(projectRoot, 'stargazer', 'Canvas.astro');

  if (existsSync(explicitDefault)) {
    canvases.default = canvases.default || normalizePosix(explicitDefault);
    hasUserCanvas = true;
  }

  canvases['__sg_builtin'] = normalizePosix(builtinCanvasPath);

  const defaultCanvas =
    sgConfig.defaultCanvas && canvases[sgConfig.defaultCanvas]
      ? sgConfig.defaultCanvas
      : canvases.default
        ? 'default'
        : '__sg_builtin';

  return { canvases, defaultCanvas, hasUserCanvas };
}

function readPackageTitle(projectRoot: string): string {
  const pkgPath = join(projectRoot, 'package.json');
  if (existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf-8'));
      if (typeof pkg.name === 'string' && pkg.name.trim()) return pkg.name.trim();
    } catch { }
  }
  return projectRoot.split(/[/\\]/).filter(Boolean).pop() || 'Astro Project';
}

export async function buildRegistrySnapshot(
  projectRoot: string,
  sgConfig: StargazerConfig,
  userAstroCfg: Record<string, any>,
  mode: 'dev' | 'build',
  basePath: string,
  builtinCanvasPath: string
): Promise<StargazerRegistry> {
  const { canvases, defaultCanvas, hasUserCanvas } = resolveCanvases(
    projectRoot,
    sgConfig,
    builtinCanvasPath
  );

  const { stories, coveredComponents } = await discoverStories(projectRoot, sgConfig);
  const { locales, defaultLocale, localeProp } = normalizeLocalesConfig(sgConfig.locales);
  const effectiveDefaultProps: Record<string, unknown> = {
    ...(defaultLocale ? { [localeProp]: defaultLocale } : {}),
    ...(sgConfig.defaultProps || {}),
  };
  const effectiveConfig: StargazerConfig =
    Object.keys(effectiveDefaultProps).length > 0
      ? { ...sgConfig, defaultProps: effectiveDefaultProps }
      : sgConfig;
  const { zeroProps, needsStory } = analyzeProjectComponents(
    projectRoot,
    effectiveConfig,
    coveredComponents,
    localeProp
  );

  for (const s of stories) {
    const key = s.canvasKey && canvases[s.canvasKey] ? s.canvasKey : defaultCanvas;
    s.canvasKey = key;
    s.canvasPath = canvases[key];
  }
  for (const zp of zeroProps) {
    zp.canvasKey = defaultCanvas;
    zp.canvasPath = canvases[defaultCanvas];
  }

  // Build CategorySummary list merging case variants cleanly (e.g. 'UI' + 'ui' -> 'UI')
  const catMap = new Map<string, { slug: string; name: string; storyCount: number; autoCount: number }>();
  for (const s of stories) {
    const key = slugify(s.category);
    const existing = catMap.get(key) || { slug: key, name: s.category, storyCount: 0, autoCount: 0 };
    s.category = existing.name;
    existing.storyCount++;
    catMap.set(key, existing);
  }
  for (const z of zeroProps) {
    const key = slugify(z.category);
    const existing = catMap.get(key) || { slug: key, name: z.category, storyCount: 0, autoCount: 0 };
    z.category = existing.name;
    existing.autoCount++;
    catMap.set(key, existing);
  }

  const categories: CategorySummary[] = [...catMap.values()]
    .map((entry) => ({
      slug: entry.slug,
      name: entry.name,
      storyCount: entry.storyCount,
      autoCount: entry.autoCount,
      totalPreviewable: entry.storyCount + entry.autoCount,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const darkMode =
    sgConfig.darkMode === false
      ? false
      : {
          method: sgConfig.darkMode?.method || 'data-theme',
          attribute: sgConfig.darkMode?.attribute || 'color-scheme',
          target: sgConfig.darkMode?.target || 'html',
          dark: sgConfig.darkMode?.dark || 'dark',
          light: sgConfig.darkMode?.light || 'light',
        };

  void userAstroCfg;

  return {
    version: '2.0.0',
    projectTitle: sgConfig.title || readPackageTitle(projectRoot),
    basePath,
    isBuild: mode === 'build',
    hasUserCanvas,
    canvases,
    defaultCanvas,
    locales,
    defaultLocale,
    localeProp,
    config: {
      ...sgConfig,
      darkMode,
    },
    stories,
    zeroProps,
    needsStory,
    categories,
  };
}

export async function loadSanitizedAstroConfig(options: LoadConfigOptions): Promise<PreparedStargazer> {
  const projectRoot = resolve(options.projectRoot);
  const pkgRoot = resolve(dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
  const builtinCanvasPath = join(pkgRoot, 'src', 'layouts', 'stargazer-default.astro');

  const sgConfig = await loadUserStargazerConfig(projectRoot);
  const userAstroCfg = await loadUserAstroConfig(projectRoot);

  // Guard against legacy v1 `base: '/stargazer'` colliding with `<root>/stargazer/` in Vite unless overridden
  const rawBase =
    options.baseOverride ??
    (sgConfig.base === '/stargazer' && (existsSync(join(projectRoot, 'stargazer')) || 'mode' in sgConfig)
      ? '/'
      : sgConfig.base);
  const basePath = normalizeBasePath(rawBase, options.mode);
  const outDir = resolve(projectRoot, options.outDirOverride || sgConfig.outDir || 'dist-stargazer');

  const sgRoot = join(projectRoot, '.stargazer');
  const sandboxSrcDir = join(sgRoot, 'src');
  const generatedDir = join(sandboxSrcDir, '_generated');

  if (!existsSync(sandboxSrcDir)) mkdirSync(sandboxSrcDir, { recursive: true });
  writeFileSync(join(sgRoot, '.gitignore'), '*\n', 'utf-8');

  const userSrcRel =
    typeof userAstroCfg.srcDir === 'string'
      ? normalizePosix(relative(projectRoot, resolve(projectRoot, userAstroCfg.srcDir))) || 'src'
      : 'src';

  ensureContentBridge(projectRoot, userSrcRel, sandboxSrcDir);

  const registry = await buildRegistrySnapshot(
    projectRoot,
    sgConfig,
    userAstroCfg,
    options.mode,
    basePath,
    builtinCanvasPath
  );

  const fontCssVariables: string[] = Array.isArray(userAstroCfg.fonts)
    ? userAstroCfg.fonts
        .map((f: any) => f?.cssVariable)
        .filter((v: unknown): v is string => typeof v === 'string' && v.startsWith('--'))
    : [];

  const wrappers = generateAllWrappers(registry, generatedDir, projectRoot, fontCssVariables);

  const userPublicDir =
    typeof userAstroCfg.publicDir === 'string'
      ? resolve(projectRoot, userAstroCfg.publicDir)
      : join(projectRoot, 'public');

  const hasUserPublic = existsSync(userPublicDir);
  const emptyPublicDir = join(sgRoot, 'empty-public');
  if (!hasUserPublic) {
    mkdirSync(emptyPublicDir, { recursive: true });
  }

  const userIntegrations = sanitizeUserIntegrations(userAstroCfg.integrations);
  const userVite = userAstroCfg.vite && typeof userAstroCfg.vite === 'object' ? userAstroCfg.vite : {};
  const existingAllow = Array.isArray(userVite?.server?.fs?.allow) ? userVite.server.fs.allow : [];
  const existingNoExternal = Array.isArray(userVite?.ssr?.noExternal) ? userVite.ssr.noExternal : [];
  const existingOptExclude = Array.isArray(userVite?.optimizeDeps?.exclude) ? userVite.optimizeDeps.exclude : [];

  const port = options.portOverride ?? sgConfig.port ?? 4333;
  const host = options.hostOverride ?? '127.0.0.1';

  const sanitizedImage = sanitizeImageConfig(userAstroCfg.image);

  const inlineConfig: AstroInlineConfig = {
    configFile: false,
    root: projectRoot,
    srcDir: sandboxSrcDir,
    publicDir: hasUserPublic ? userPublicDir : emptyPublicDir,
    outDir,
    base: basePath,
    output: 'static',
    trailingSlash: 'ignore',
    security: { checkOrigin: false },
    server: {
      port,
      host,
    },
    ...(Array.isArray(userAstroCfg.fonts) ? { fonts: userAstroCfg.fonts } : {}),
    ...(sanitizedImage ? { image: sanitizedImage } : {}),
    ...(userAstroCfg.markdown ? { markdown: userAstroCfg.markdown } : {}),
    ...(userAstroCfg.env ? { env: userAstroCfg.env } : {}),
    vite: {
      ...userVite,
      server: {
        ...(userVite.server || {}),
        fs: {
          ...(userVite.server?.fs || {}),
          allow: [...new Set([projectRoot, pkgRoot, ...existingAllow])],
        },
      },
      ssr: {
        ...(userVite.ssr || {}),
        noExternal: [...new Set(['astro-stargazer', ...existingNoExternal])],
      },
      optimizeDeps: {
        ...(userVite.optimizeDeps || {}),
        exclude: [...new Set(['astro-stargazer', ...existingOptExclude])],
      },
    },
    integrations: [
      ...userIntegrations,
      createStargazerInternalIntegration({
        projectRoot,
        pkgRoot,
        generatedDir,
        sgConfig,
        userAstroCfg,
        registry,
        wrappers,
        builtinCanvasPath,
        fontCssVariables,
      }),
    ],
  };

  return {
    projectRoot,
    outDir,
    basePath,
    registry,
    inlineConfig,
  };
}
