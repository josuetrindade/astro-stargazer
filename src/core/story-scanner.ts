import ts from 'typescript';
import { readdirSync, statSync, existsSync, readFileSync } from 'node:fs';
import { join, relative, basename } from 'node:path';
import type { CanvasLayoutMode, DiscoveredStory, StargazerConfig, StoryMeta } from '../types.js';
import { extractAstroFrontmatter, slugify } from './ast-analyzer.js';

function isStoryFilename(name: string): boolean {
  return name.endsWith('.story.astro') || name.endsWith('.stargazer.astro');
}

function stripStorySuffix(filename: string): string {
  return filename
    .replace(/\.story\.astro$/i, '')
    .replace(/\.stargazer\.astro$/i, '')
    .replace(/\.astro$/i, '');
}

function findStoryFiles(root: string, searchDirs: string[]): string[] {
  const results = new Set<string>();
  const skipDirs = new Set(['node_modules', 'dist', 'dist-stargazer', '.git', '.astro', '.stargazer']);

  function walk(dir: string) {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir)) {
      if (skipDirs.has(entry) || entry.startsWith('.')) continue;
      const full = join(dir, entry);
      try {
        const st = statSync(full);
        if (st.isDirectory()) {
          walk(full);
        } else if (isStoryFilename(entry)) {
          results.add(full);
        }
      } catch { }
    }
  }

  for (const dir of searchDirs) {
    walk(join(root, dir));
  }
  return [...results].sort();
}

function extractExportedMeta(frontmatter: string): StoryMeta {
  const meta: StoryMeta = {};
  if (!frontmatter.trim()) return meta;

  const sf = ts.createSourceFile('story.ts', frontmatter, ts.ScriptTarget.Latest, true);
  for (const stmt of sf.statements) {
    if (
      ts.isVariableStatement(stmt) &&
      stmt.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
    ) {
      for (const decl of stmt.declarationList.declarations) {
        if (
          ts.isIdentifier(decl.name) &&
          decl.name.text === 'stargazer' &&
          decl.initializer &&
          ts.isObjectLiteralExpression(decl.initializer)
        ) {
          for (const prop of decl.initializer.properties) {
            if (!ts.isPropertyAssignment(prop)) continue;
            const key =
              ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name) ? prop.name.text : '';
            if (!key) continue;
            if (ts.isStringLiteral(prop.initializer) || ts.isNoSubstitutionTemplateLiteral(prop.initializer)) {
              const val = prop.initializer.text;
              if (key === 'title') meta.title = val;
              else if (key === 'description') meta.description = val;
              else if (key === 'category') meta.category = val;
              else if (key === 'canvas') meta.canvas = val;
              else if (key === 'bodyClass') meta.bodyClass = val;
              else if (key === 'layout' && (val === 'padded' || val === 'fullscreen' || val === 'centered')) {
                meta.layout = val as CanvasLayoutMode;
              }
            } else if (key === 'order' && ts.isNumericLiteral(prop.initializer)) {
              meta.order = Number(prop.initializer.text);
            }
          }
        }
      }
    }
  }

  return meta;
}

function extractTemplateBody(source: string): string {
  const match = source.match(/^\uFEFF?\s*---\s*\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/);
  if (match) {
    return source.slice(match[0].length);
  }
  const emptyMatch = source.match(/^\uFEFF?\s*---\s*\r?\n---(?:\r?\n|$)/);
  if (emptyMatch) {
    return source.slice(emptyMatch[0].length);
  }
  return source;
}

export function extractVariantsFromTemplate(template: string): string[] {
  // Remove HTML comments so commented-out variants aren't picked up
  const clean = template.replace(/<!--[\s\S]*?-->/g, '');
  const variants: string[] = [];
  const seen = new Set<string>();
  const tagRe = /<Variant\b([\s\S]*?)(?:\/>|>)/g;
  let tagMatch: RegExpExecArray | null;

  while ((tagMatch = tagRe.exec(clean)) !== null) {
    const attrs = tagMatch[1];
    const nameMatch = attrs.match(
      /\bname\s*=\s*(?:"([^"]+)"|'([^']+)'|\{\s*(?:"([^"]+)"|'([^']+)'|`([^`]+)`)\s*\})/
    );
    const val =
      nameMatch?.[1] ?? nameMatch?.[2] ?? nameMatch?.[3] ?? nameMatch?.[4] ?? nameMatch?.[5];
    if (val && !seen.has(val)) {
      seen.add(val);
      variants.push(val);
    }
  }

  return variants;
}

export function extractReferencedLocalComponents(frontmatter: string, storyAbsPath: string, projectRoot: string): string[] {
  const referenced: string[] = [];
  if (!frontmatter.trim()) return referenced;
  const sf = ts.createSourceFile('story.ts', frontmatter, ts.ScriptTarget.Latest, true);
  const storyDir = join(storyAbsPath, '..');

  for (const stmt of sf.statements) {
    if (ts.isImportDeclaration(stmt) && ts.isStringLiteral(stmt.moduleSpecifier)) {
      const spec = stmt.moduleSpecifier.text;
      if (!spec.endsWith('.astro')) continue;
      if (spec.startsWith('.')) {
        const abs = join(storyDir, spec);
        referenced.push(relative(projectRoot, abs).replace(/\\/g, '/'));
      } else if (spec.startsWith('/src/') || spec.startsWith('src/')) {
        referenced.push(spec.replace(/^\//, ''));
      }
    }
  }
  return referenced;
}

export function parseStoryFile(absPath: string, projectRoot: string): {
  story: DiscoveredStory;
  referencedComponents: string[];
} {
  const source = readFileSync(absPath, 'utf-8');
  const frontmatter = extractAstroFrontmatter(source);
  const template = extractTemplateBody(source);
  const meta = extractExportedMeta(frontmatter);
  const variants = extractVariantsFromTemplate(template);
  const rel = relative(projectRoot, absPath).replace(/\\/g, '/');
  const rawBaseName = stripStorySuffix(basename(absPath));

  let name = rawBaseName;
  let category = meta.category || '';

  if (meta.title) {
    const parts = meta.title
      .split('/')
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length >= 2) {
      if (!category) category = parts.slice(0, -1).join('/');
      name = parts[parts.length - 1];
    } else if (parts.length === 1) {
      name = parts[0];
    }
  }

  if (!category) {
    const pathParts = rel.replace(/^(?:src\/components\/|src\/|stargazer\/)/, '').split('/');
    category = pathParts.length > 1 ? pathParts.slice(0, -1).join('/') : 'Stories';
  }

  const referencedComponents = extractReferencedLocalComponents(frontmatter, absPath, projectRoot);

  return {
    story: {
      kind: 'story',
      slug: slugify(`${category}-${name}`),
      name,
      title: meta.title || `${category} / ${name}`,
      description: meta.description,
      category,
      filePath: `./${rel}`,
      canvasKey: meta.canvas,
      bodyClass: meta.bodyClass,
      layout: meta.layout || 'padded',
      order: typeof meta.order === 'number' ? meta.order : 100,
      variants,
    },
    referencedComponents,
  };
}

function resolveStoryRoots(config: StargazerConfig): { roots: string[]; filters: RegExp[] } {
  const raw = Array.isArray(config.stories)
    ? config.stories.map((s) => String(s || '').trim()).filter(Boolean)
    : [];
  if (raw.length === 0) {
    return { roots: ['src', 'stargazer'], filters: [] };
  }
  const roots = new Set<string>();
  const filters: RegExp[] = [];
  for (const pat of raw) {
    const clean = pat.replace(/\\/g, '/').replace(/^\.\//, '');
    const starIdx = clean.search(/[*?{[]/);
    const prefix = (starIdx >= 0 ? clean.slice(0, starIdx) : clean).replace(/\/+$/, '');
    const firstSeg = (prefix || clean).split('/')[0];
    roots.add(firstSeg && !/[*?{[]/.test(firstSeg) ? firstSeg : '.');
    const escaped = clean
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*\*\//g, '___GLOBSTARSLASH___')
      .replace(/\*\*/g, '___GLOBSTAR___')
      .replace(/\*/g, '[^/]*')
      .replace(/___GLOBSTARSLASH___/g, '(?:.+/)?')
      .replace(/___GLOBSTAR___/g, '.*');
    filters.push(new RegExp(`^${escaped}$`));
  }
  return { roots: [...roots], filters };
}

export async function discoverStories(
  projectRoot: string,
  config: StargazerConfig
): Promise<{ stories: DiscoveredStory[]; coveredComponents: Set<string> }> {
  const { roots, filters } = resolveStoryRoots(config);
  const files = findStoryFiles(projectRoot, roots).filter((absFile) => {
    if (filters.length === 0) return true;
    const rel = relative(projectRoot, absFile).replace(/\\/g, '/');
    return filters.some((re) => re.test(rel));
  });

  const parsed = files.map((file) => parseStoryFile(file, projectRoot));
  const stories = parsed.map((p) => p.story);
  const coveredComponents = new Set<string>();
  for (const p of parsed) {
    for (const c of p.referencedComponents) {
      coveredComponents.add(c);
    }
  }

  stories.sort((a, b) => a.order - b.order || a.category.localeCompare(b.category) || a.name.localeCompare(b.name));

  // Ensure deterministic unique slugs
  const seen = new Map<string, number>();
  for (const s of stories) {
    const n = seen.get(s.slug) || 0;
    if (n > 0) s.slug = `${s.slug}-${n + 1}`;
    seen.set(s.slug, n + 1);
  }

  return { stories, coveredComponents };
}
