import type { AstroIntegration } from 'astro';
import { existsSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join, relative, dirname } from 'node:path';
import { analyzeProjectComponents, analyzeAstroComponent } from './core/ast-analyzer.js';
import { discoverStories } from './core/story-scanner.js';
import { loadProjectModule, loadSanitizedAstroConfig } from './core/config-loader.js';
import { createScaffoldStorySource, detectProjectCssAndFonts } from './core/wrapper-generator.js';

export type {
  StargazerConfig,
  DarkModeConfig,
  NavLink,
  LocaleOption,
  LocalesConfig,
  NormalizedLocale,
  StoryMeta,
  DiscoveredStory,
  ZeroPropComponent,
  NeedsStoryComponent,
  RequiredPropInfo,
  CategorySummary,
  StargazerRegistry,
  CanvasLayoutMode,
} from './types.js';
export { defineConfig } from './types.js';

export interface RunOptions {
  root?: string;
  port?: number;
  host?: string | boolean;
  base?: string;
  outDir?: string;
  yes?: boolean;
}

/**
 * Helpful error if an integration from v1.x is still referenced in astro.config.mjs.
 */
export default function stargazerLegacyGuard(): AstroIntegration {
  return {
    name: 'astro-stargazer',
    hooks: {
      'astro:config:setup': ({ logger }) => {
        logger.warn(
          '[astro-stargazer v2.0] Stargazer now runs as an isolated CLI workshop (`npx stargazer`) instead of injecting routes into your app config. Remove `stargazer()` from astro.config.* and run `npx stargazer init`.'
        );
      },
    },
  };
}

export async function startStargazer(options: RunOptions = {}) {
  const root = options.root || process.cwd();
  const port = options.port || 4333;
  const host = options.host ?? '127.0.0.1';
  const prepared = await loadSanitizedAstroConfig({
    projectRoot: root,
    mode: 'dev',
    baseOverride: options.base,
    portOverride: port,
    hostOverride: host,
  });
  const { dev: astroDev } = await loadProjectModule(root, 'astro');
  const server = await astroDev(prepared.inlineConfig);
  return { server, basePath: prepared.basePath, registry: prepared.registry };
}

export async function buildStargazer(options: RunOptions = {}) {
  const root = options.root || process.cwd();
  const prepared = await loadSanitizedAstroConfig({
    projectRoot: root,
    mode: 'build',
    baseOverride: options.base ?? '/',
    outDirOverride: options.outDir,
  });
  const { build: astroBuild } = await loadProjectModule(root, 'astro');
  await astroBuild(prepared.inlineConfig);
  return { outDir: prepared.outDir, basePath: prepared.basePath, registry: prepared.registry };
}

export async function initStargazer(options: RunOptions = {}) {
  const root = options.root || process.cwd();
  const sgDir = join(root, 'stargazer');
  const canvasPath = join(sgDir, 'Canvas.astro');
  const configPath = join(root, 'stargazer.config.ts');

  if (!existsSync(sgDir)) mkdirSync(sgDir, { recursive: true });

  const detected = await detectProjectCssAndFonts(root);
  const createdFiles: string[] = [];

  if (!existsSync(canvasPath)) {
    const cssImports = detected.srcCssImports
      .map((relPath) => `import '${relPath.replace(/^\//, '../')}';`)
      .join('\n');
    const publicLinks = detected.publicCssPaths
      .map((pubPath) => `    <link rel="stylesheet" href="${pubPath}" />`)
      .join('\n');
    const fontImport = detected.fontCssVariables.length > 0 ? `import { Font } from 'astro:assets';\n` : '';
    const fontTags = detected.fontCssVariables
      .map((cssVar) => `    <Font cssVariable=${JSON.stringify(cssVar)} />`)
      .join('\n');

    const canvasSource = `---
${fontImport}${cssImports}
export interface Props {
  title?: string;
  bodyClass?: string;
  layout?: 'padded' | 'fullscreen' | 'centered';
  lang?: string;
  dir?: 'ltr' | 'rtl';
}

const {
  title = 'Stargazer Preview',
  bodyClass = '',
  layout = 'padded',
  lang = 'en',
  dir = 'ltr',
} = Astro.props;
---

<!doctype html>
<html lang={lang} dir={dir} data-theme="dark">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>{title}</title>
${fontTags}${fontTags && publicLinks ? '\n' : ''}${publicLinks}
    <slot name="head" />
    <style>
      *, *::before, *::after { box-sizing: border-box; }
      html, body { margin: 0; padding: 0; min-height: 100vh; }
      html[data-theme="light"] body { background-color: #f6f5f1; color: #18181f; }
      html[data-theme="dark"] body { background-color: #0e0e14; color: #f2f2f7; }
    </style>
  </head>
  <body class={bodyClass || undefined} data-sg-layout={layout}>
    <slot />
  </body>
</html>
`;
    writeFileSync(canvasPath, canvasSource, 'utf-8');
    createdFiles.push('stargazer/Canvas.astro');
  }

  if (!existsSync(configPath)) {
    const cfgSource = `import { defineConfig } from 'astro-stargazer';

export default defineConfig({
  canvas: './stargazer/Canvas.astro',
  autoZeroProp: true,
  darkMode: {
    method: 'data-theme',
    dark: 'dark',
    light: 'light',
  },
});
`;
    writeFileSync(configPath, cfgSource, 'utf-8');
    createdFiles.push('stargazer.config.ts');
  }

  return {
    createdFiles,
    detected,
    existingStories: await discoverStories(root, {}),
  };
}

export async function scaffoldStory(componentRelPath: string, options: RunOptions = {}) {
  const root = options.root || process.cwd();
  const absComp = join(root, componentRelPath.replace(/^\.?\//, ''));
  if (!existsSync(absComp)) {
    throw new Error(`Component not found: ${absComp}`);
  }
  const source = readFileSync(absComp, 'utf-8');
  const analysis = analyzeAstroComponent(source, absComp, root);
  const storyPath = absComp.replace(/\.astro$/i, '.story.astro');
  const relCompImport = './' + relative(dirname(storyPath), absComp).replace(/\\/g, '/');
  const content = createScaffoldStorySource(analysis, relCompImport);
  writeFileSync(storyPath, content, 'utf-8');
  return {
    storyPath: relative(root, storyPath).replace(/\\/g, '/'),
    requiredProps: analysis.requiredProps,
  };
}

export { analyzeProjectComponents, analyzeAstroComponent, discoverStories };
