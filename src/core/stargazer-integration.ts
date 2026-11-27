import type { AstroIntegration } from 'astro';
import { copyFileSync, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { StargazerConfig, StargazerRegistry } from '../types.js';
import type { GeneratedWrappers } from './wrapper-generator.js';
import { buildRegistrySnapshot, loadUserStargazerConfig } from './config-loader.js';
import { generateAllWrappers } from './wrapper-generator.js';

const TRANSFORMED_ASSET_RE =
  /^(.+\.[A-Za-z0-9_-]+)_[A-Za-z0-9-]+(\.(?:webp|png|jpe?g|avif|gif))$/i;

function collectTextAssets(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    try {
      const st = statSync(full);
      if (st.isDirectory()) {
        collectTextAssets(full, out);
      } else if (st.isFile()) {
        const ext = extname(entry).toLowerCase();
        if (ext === '.css' || ext === '.html') {
          out.push(full);
        }
      }
    } catch {
      // Skip unreadable entries
    }
  }
  return out;
}

/**
 * Restore un-suffixed hashed image files referenced by built CSS/HTML when Astro's
 * static image pipeline unlinks the original asset after emitting `_<hash>` variants.
 */
export function restoreCssReferencedAssets(outDir: string, assetsDirName = '_astro'): string[] {
  const cleanAssetsDir = assetsDirName.replace(/^\/+|\/+$/g, '') || '_astro';
  const assetsDir = join(outDir, cleanAssetsDir);
  if (!existsSync(assetsDir)) return [];

  const assetEntries = readdirSync(assetsDir);
  const existingFiles = new Set(assetEntries);
  const bestSiblingByOriginal = new Map<string, { file: string; size: number }>();

  for (const file of assetEntries) {
    const match = file.match(TRANSFORMED_ASSET_RE);
    if (!match) continue;
    const originalName = `${match[1]}${match[2]}`;
    if (existingFiles.has(originalName)) continue;

    const full = join(assetsDir, file);
    try {
      const st = statSync(full);
      if (!st.isFile()) continue;
      const currentBest = bestSiblingByOriginal.get(originalName);
      if (!currentBest || st.size > currentBest.size) {
        bestSiblingByOriginal.set(originalName, { file, size: st.size });
      }
    } catch {
      // Ignore transient file stats
    }
  }

  if (bestSiblingByOriginal.size === 0) return [];

  const textFiles = collectTextAssets(outDir);
  if (textFiles.length === 0) return [];

  const contents = textFiles.map((f) => readFileSync(f, 'utf-8'));
  const restored: string[] = [];

  for (const [originalName, sibling] of bestSiblingByOriginal) {
    if (contents.some((c) => c.includes(originalName))) {
      copyFileSync(join(assetsDir, sibling.file), join(assetsDir, originalName));
      restored.push(originalName);
    }
  }

  return restored;
}

const VIRTUAL_ID = 'virtual:stargazer:registry';
const RESOLVED_VIRTUAL_ID = '\0' + VIRTUAL_ID;

export interface InternalIntegrationOptions {
  projectRoot: string;
  pkgRoot: string;
  generatedDir: string;
  sgConfig: StargazerConfig;
  userAstroCfg: Record<string, any>;
  registry: StargazerRegistry;
  wrappers: GeneratedWrappers;
  builtinCanvasPath: string;
  fontCssVariables: string[];
}

function routePattern(suffix: string): string {
  const cleanSuffix = suffix.replace(/^\/+/, '');
  return cleanSuffix ? `/${cleanSuffix}` : '/';
}

export function createStargazerInternalIntegration(
  opts: InternalIntegrationOptions
): AstroIntegration {
  let activeRegistry = opts.registry;
  let activeWrappers = opts.wrappers;
  const routesDir = join(opts.pkgRoot, 'src', 'routes');

  return {
    name: 'astro-stargazer-workshop',
    hooks: {
      'astro:config:setup': ({ injectRoute, updateConfig }) => {
        // NOTE: Astro strips `config.base` before matching injected routes, so patterns are always relative to `/`.
        injectRoute({
          pattern: routePattern(''),
          entrypoint: join(routesDir, 'index.astro'),
          prerender: true,
        });
        injectRoute({
          pattern: routePattern('story/[slug]'),
          entrypoint: join(routesDir, 'story.astro'),
          prerender: true,
        });
        injectRoute({
          pattern: routePattern('auto/[slug]'),
          entrypoint: join(routesDir, 'auto.astro'),
          prerender: true,
        });
        injectRoute({
          pattern: routePattern('category/[cat]'),
          entrypoint: join(routesDir, 'category.astro'),
          prerender: true,
        });
        injectRoute({
          pattern: routePattern('documentation'),
          entrypoint: join(routesDir, 'documentation.astro'),
          prerender: true,
        });

        // Frame routes for stories, auto zero-props, and categories
        for (const [slug, entry] of activeWrappers.storyFrames) {
          injectRoute({
            pattern: routePattern(`frame/story/${slug}`),
            entrypoint: entry,
            prerender: true,
          });
        }
        for (const [slug, entry] of activeWrappers.autoFrames) {
          injectRoute({
            pattern: routePattern(`frame/auto/${slug}`),
            entrypoint: entry,
            prerender: true,
          });
        }
        for (const [slug, entry] of activeWrappers.categoryFrames) {
          injectRoute({
            pattern: routePattern(`frame/category/${slug}`),
            entrypoint: entry,
            prerender: true,
          });
        }
        for (const item of activeWrappers.localeStoryFrames) {
          injectRoute({
            pattern: routePattern(`frame/locale/${item.locale}/story/${item.slug}`),
            entrypoint: item.entry,
            prerender: true,
          });
        }
        for (const item of activeWrappers.localeAutoFrames) {
          injectRoute({
            pattern: routePattern(`frame/locale/${item.locale}/auto/${item.slug}`),
            entrypoint: item.entry,
            prerender: true,
          });
        }
        for (const item of activeWrappers.localeCategoryFrames) {
          injectRoute({
            pattern: routePattern(`frame/locale/${item.locale}/category/${item.slug}`),
            entrypoint: item.entry,
            prerender: true,
          });
        }

        updateConfig({
          vite: {
            plugins: [
              {
                name: 'stargazer-virtual-registry',
                resolveId(id: string) {
                  if (id === VIRTUAL_ID) return RESOLVED_VIRTUAL_ID;
                },
                load(id: string) {
                  if (id === RESOLVED_VIRTUAL_ID) {
                    return `export const registry = ${JSON.stringify(activeRegistry)}; export default registry;`;
                  }
                },
              },
            ],
          },
        });
      },

      'astro:server:setup': ({ server, logger }) => {
        let timer: ReturnType<typeof setTimeout> | null = null;
        let currentSgConfig = opts.sgConfig;

        const scheduleRefresh = (filePath: string) => {
          const norm = filePath.replace(/\\/g, '/');
          if (norm.includes('/.stargazer/') || norm.includes('/node_modules/')) return;
          if (!norm.endsWith('.astro') && !norm.includes('stargazer.config')) return;

          if (timer) clearTimeout(timer);
          timer = setTimeout(async () => {
            try {
              if (norm.includes('stargazer.config')) {
                currentSgConfig = await loadUserStargazerConfig(opts.projectRoot);
              }
              const prevRouteKeys = new Set([
                ...activeRegistry.stories.map((s) => `story:${s.slug}`),
                ...activeRegistry.zeroProps.map((z) => `auto:${z.slug}`),
                ...activeRegistry.categories.map((c) => `cat:${c.slug}`),
              ]);
              activeRegistry = await buildRegistrySnapshot(
                opts.projectRoot,
                currentSgConfig,
                opts.userAstroCfg,
                'dev',
                opts.registry.basePath,
                opts.builtinCanvasPath
              );
              const nextRouteKeys = [
                ...activeRegistry.stories.map((s) => `story:${s.slug}`),
                ...activeRegistry.zeroProps.map((z) => `auto:${z.slug}`),
                ...activeRegistry.categories.map((c) => `cat:${c.slug}`),
              ];
              if (nextRouteKeys.some((k) => !prevRouteKeys.has(k))) {
                logger.info(
                  '[stargazer] New story or auto-preview route detected. Restart `npx stargazer` to mount new routes.'
                );
              }
              activeWrappers = generateAllWrappers(
                activeRegistry,
                opts.generatedDir,
                opts.projectRoot,
                opts.fontCssVariables
              );
              const mod = server.moduleGraph.getModuleById(RESOLVED_VIRTUAL_ID);
              if (mod) {
                server.moduleGraph.invalidateModule(mod);
              }
              server.ws.send({ type: 'full-reload', path: '*' });
            } catch (err) {
              logger.error(`[stargazer] Refresh failed: ${err}`);
            }
          }, 200);
        };

        server.watcher.on('change', scheduleRefresh);
        server.watcher.on('add', scheduleRefresh);
        server.watcher.on('unlink', scheduleRefresh);
      },

      'astro:build:done': ({ dir }) => {
        try {
          const outDir = fileURLToPath(dir);
          const assetsFolder = opts.userAstroCfg?.build?.assets || '_astro';
          restoreCssReferencedAssets(outDir, assetsFolder);
        } catch {
          // Never fail build on optional asset restoration
        }
      },
    },
  };
}
