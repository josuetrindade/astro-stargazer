# Astro Stargazer v2.0 — Complete Documentation

Online Documentation: **[astro-stargazer.pages.dev/documentation](https://astro-stargazer.pages.dev/documentation)**  
Live Static Demo: **[astro-stargazer.pages.dev/demo](https://astro-stargazer.pages.dev/demo)**

---

## Table of Contents

1. [Why Stargazer v2](#why-stargazer-v2)
2. [Requirements](#requirements)
3. [Installation & CLI](#installation--cli)
4. [Clean Canvas Shells](#clean-canvas-shells)
5. [Writing Native `.story.astro` Files](#writing-native-storyastro-files)
6. [AST Zero-Prop Discovery & Needs-Story Workflow](#ast-zero-prop-discovery--needs-story-workflow)
7. [Categories (View All)](#categories-view-all)
8. [Configuration Reference](#configuration-reference)
9. [Static Builds & Hosting](#static-builds--hosting)
10. [Workshop Controls & Shortcuts](#workshop-controls--shortcuts)
11. [Sandbox Isolation Architecture](#sandbox-isolation-architecture)
12. [Migrating from v1.x](#migrating-from-v1x)
13. [Troubleshooting](#troubleshooting)

---

## Why Stargazer v2

v1.x embedded Stargazer routes inside the user's `astro.config.mjs`, guessed component props with a heuristic fuzzer, and wrapped previews with `Layout.astro`. On real production sites that design caused three recurring failures:

1. Wrapping components with `Layout.astro` leaked full-site `<Navbar>` and `<Footer>` chrome and crashed when layout props collided.
2. Heuristic mock values failed on complex signatures (`ImageMetadata`, `CollectionEntry<T>`, `Map`, named `<slot>`s, and strict unions).
3. Injecting routes into user apps conflicted with custom `src/middleware.ts` redirects, SSR adapters, and `trailingSlash: 'always'`.

Stargazer v2 replaces that entire pipeline with:
- **An isolated CLI (`npx stargazer`)** driving a sandboxed `.stargazer/src` Astro project.
- **Explicit `stargazer/Canvas.astro` shells** for clean CSS/font fidelity without page chrome.
- **Native `*.story.astro` stories** with `<Story>` and `<Variant>`.
- **TypeScript Compiler API (`typescript`) AST analysis** that automatically previews zero-prop components cleanly and asks for typed stories only where required props exist.
- **Pure static output (`npx stargazer build`)** with zero Node.js server needed for hosted previews.

---

## Requirements

- **Node.js** `>= 20.0.0`
- **Astro** `^5.0.0 || ^6.0.0 || ^7.0.0` installed in the target project

---

## Installation & CLI

```bash
npm install -D astro-stargazer
npx stargazer init
npx stargazer
```

### Commands

| Command | Flags | Description |
|---|---|---|
| `npx stargazer init` | `--root <dir>`, `--yes` | Scaffolds `stargazer/Canvas.astro` and `stargazer.config.ts` using auto-detected global CSS |
| `npx stargazer [dev]` | `--port <n>`, `--host <addr>`, `--base <path>`, `--root <dir>` | Launches the isolated workshop dev server (default `http://127.0.0.1:4333/`) |
| `npx stargazer new <Component.astro>` | `--root <dir>` | Analyzes component Props via TS AST and creates `<Component>.story.astro` |
| `npx stargazer build` | `--out <dir>`, `--base <path>`, `--root <dir>` | Builds a 100% static HTML/CSS/JS bundle (`dist-stargazer/` by default) |

---

## Clean Canvas Shells

A Canvas is a stripped HTML wrapper containing ONLY styles, fonts, CSS variables, and theme attributes needed by your components.

```astro
---
// stargazer/Canvas.astro
import { Font } from 'astro:assets';
import '../src/styles/tokens.css';
import '../src/styles/global.css';

export interface Props {
  title?: string;
  bodyClass?: string;
  layout?: 'padded' | 'fullscreen' | 'centered';
}

const { title = 'Component Preview', bodyClass = '', layout = 'padded' } = Astro.props;
---

<!doctype html>
<html lang="en" data-theme="dark">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>{title}</title>
    <Font cssVariable="--font-sans" />
    <slot name="head" />
  </head>
  <body class={bodyClass || undefined} data-sg-layout={layout}>
    <slot />
  </body>
</html>
```

### Multi-Canvas Support

Define multiple named canvases in `stargazer.config.ts`:

```ts
import { defineConfig } from 'astro-stargazer';

export default defineConfig({
  canvas: './stargazer/Canvas.astro',
  canvases: {
    cosmic: './stargazer/Canvas.astro',
    minimal: './stargazer/MinimalCanvas.astro',
    neon: './stargazer/NeonCanvas.astro',
  },
  defaultCanvas: 'cosmic',
});
```

Select a specific canvas in any story via `export const stargazer = { canvas: 'minimal' };`.

---

## Writing Native `.story.astro` Files

Stargazer discovers every `*.story.astro` and `*.stargazer.astro` file under `src/` and `stargazer/`.

```astro
---
import { Story, Variant } from 'astro-stargazer/components';
import Button from './Button.astro';

export const stargazer = {
  title: 'UI / Button',
  description: 'Interactive button variants and sizes',
  category: 'UI',       // Optional (inferred from `title` prefix or folder path)
  canvas: 'cosmic',     // Optional key from config.canvases
  bodyClass: 'ui-page', // Passed as `bodyClass` to Canvas.astro
  layout: 'centered',   // 'padded' | 'fullscreen' | 'centered'
  order: 1,             // Optional sort priority (default: 100)
};
---

<Story layout="centered">
  <Variant name="Primary" description="Default emphasis">
    <Button variant="primary" label="Continue" />
  </Variant>
  <Variant name="Disabled">
    <Button variant="primary" label="Locked" disabled />
  </Variant>
</Story>
```

### Real Data Without Mocks

- **Content Collections**: `import { getCollection } from 'astro:content';` works directly because `.stargazer/src` bridges `src/content` and `src/content.config.*`.
- **Astro Optimized Images**: Import local assets (`import img from '../assets/hero.webp'`) and pass real `ImageMetadata` objects.
- **Named Slots**: Wrap children cleanly inside `<Component><span slot="icon">...</span></Component>`.

---

## AST Zero-Prop Discovery & Needs-Story Workflow

`src/core/ast-analyzer.ts` parses every `.astro` component's frontmatter using TypeScript (`ts.createSourceFile`):

1. **Covered by Story**: If any `*.story.astro` imports the component via relative path or `/src/...`, Stargazer marks it covered.
2. **Zero-Prop Auto Preview**: Components with no `Props`, only optional (`?` / `| undefined`) props, destructured defaults (`const { label = 'Hi' } = Astro.props`), or safe `HTMLAttributes` extensions render directly under `/auto/<slug>` without boilerplate.
3. **Requires a Story**: Components with required props or external extended types appear on the Workshop home index with exact missing prop signatures and a copyable CLI command (`npx stargazer new ...`).

---

## Categories (View All) & Frame Diagnostics

Stargazer merges stories and auto-previewable zero-prop components by category (case-insensitively, e.g. `UI` and folder `ui/` combine cleanly into `/category/ui`). Opening a category renders each component in its own isolated `<iframe class="sg-cat-frame">` card inside a clean responsive stream so fixed headers or `body` rules never collide across components.

Preview toolbars also inspect initial iframe visibility: when modals, overlays, or scroll-triggered elements render `0px` visible area or `opacity: 0`, the **REVEAL** button (and a dismissible diagnostic banner on empty frames) lets you force-reveal hidden elements or copy the `npx stargazer new` scaffold command directly.

---

## Configuration Reference

`stargazer.config.ts` supports `.ts`, `.mts`, `.mjs`, and `.js`.

| Property | Type | Default | Notes |
|---|---|---|---|
| `title` | `string` | Package `name` | Workshop header title |
| `canvas` | `string` | `./stargazer/Canvas.astro` | Default Canvas wrapper path |
| `canvases` | `Record<string, string>` | `{}` | Named Canvas wrappers |
| `defaultCanvas` | `string` | `'default'` | Default canvas key |
| `componentsDir` | `string` | `'src/components'` | Auto-scan root |
| `autoZeroProp` | `boolean` | `true` | Enable `/auto/<slug>` previews |
| `defaultProps` | `Record<string, unknown>` | `{}` | Explicit props injected into matching `/auto/<slug>` components (e.g. `{ lang: 'en' }`) |
| `locales` | `Array<string \| LocaleOption> \| LocalesConfig` | `undefined` | Opt-in toolbar locale & RTL switcher (pills `<= 4`, select `> 4`) |
| `previewPrimitives` | `boolean` | `false` | Opt-in synthetic primitive preview (`string`, `number`, `boolean`, string-literal unions) |
| `exclude` | `string[]` | `['src/components/seo', 'src/components/analytics']` | Path prefixes skipped during AST scan |
| `stories` | `string[]` | `['src/**/*.story.astro']` | Story discovery locations |
| `darkMode` | `DarkModeConfig \| false` | `data-theme` (`dark`/`light` on `html`) | Set `method: 'class'`, `'attribute'`, or `false` |
| `base` | `string` | `'/'` | Subpath mount (useful with `build --base /demo`) |
| `outDir` | `string` | `'dist-stargazer'` | Output path for static builds |
| `port` | `number` | `4333` | Dev server port |
| `logoHref` | `string` | `'/'` | Anchor target for the brand mark |
| `navLinks` | `{ label, href, target?, highlight? }[]` | `[]` | Custom top-right navigation links |

---

## Static Builds & Hosting

```bash
npx stargazer build --base /demo --out dist/demo
```

Because every workshop route and iframe preview route uses `export const prerender = true` and unified DOM + `postMessage` variant filtering, the output directory (`dist/demo`) contains pure static HTML, CSS, JS, fonts, and optimized images. No SSR adapter or Node container is required.

---

## Workshop Controls & Shortcuts

| Key | Action |
|---|---|
| `F` | Full width viewport |
| `1` – `5` | Switch between `2560`, `1440`, `1024`, `780`, `390` viewports |
| `+` / `-` | Step iframe zoom (`100%`, `75%`, `50%`, `25%`) when viewport <= `1024px` |
| `D` / `L` | Switch frame canvas to Dark or Light mode |
| `Left` / `Right` | Previous / Next story or auto component |
| `R` | Reload active preview iframe |

State (`vp`, `zoom`, `variant`) is persisted in the URL query string and `localStorage` so links can be shared directly.

---

## Sandbox Isolation Architecture

1. **Workspace Sandbox**: Stargazer creates `.stargazer/src/` (gitignored automatically) and points Astro's `srcDir` there while keeping `root: projectRoot`.
2. **Clean Routing & Zero Middleware Interference**: Because `.stargazer/src` has no `pages/` or `middleware.*`, user SSR routes, catch-alls, and auth/i18n redirects are bypassed by Astro itself.
3. **Adapter Stripping**: Deployment integrations (`cloudflare`, `vercel`, `netlify`, `sitemap`, etc.) are filtered out so static output always works cleanly; UI framework integrations (`react`, `svelte`, `vue`, `mdx`, etc.) and Tailwind Vite plugins stay active.
4. **Content Bridge**: If `src/content` or `src/content.config.*` exists, Stargazer creates a junction/symlink and re-export bridge inside `.stargazer/src` so `getCollection()` works seamlessly.
5. **Project-Local Module Resolution**: `astro` and `vite` are resolved dynamically from your project's `node_modules` first, avoiding dual-Astro or native Sharp version collisions.

---

## Migrating from v1.x

1. Remove `stargazer` from `astro.config.mjs` (`integrations: [stargazer()]` -> deleted) and remove any middleware exemptions (`isStargazerPath`).
2. Move `astro-stargazer` to `devDependencies`: `npm install -D astro-stargazer`.
3. Create `stargazer/Canvas.astro` via `npx stargazer init`.
4. Create `*.story.astro` files for components that accept props (`npx stargazer new path/to/Comp.astro`).
5. Update `stargazer.config.ts` to remove v1 fields (`mode`, `layouts`, `defaultLayout`, `components`, `layoutProps`, `buildable`).

---

## Troubleshooting

- **My component has no styles**: Check `stargazer/Canvas.astro` and import your Tailwind entry / CSS reset / custom font `<Font cssVariable="--font-..." />` there.
- **Dark mode toggle doesn't affect my component**: Match `darkMode` in `stargazer.config.ts` to what your CSS uses (`method: 'class'` for `html.dark`, `method: 'data-theme'` for `[data-theme="dark"]`, or `method: 'attribute'`).
- **A component shows under "Requires a Story" instead of Auto Preview**: That means its TS signature has at least one required prop without a destructuring default, or extends an external TypeScript type. Run the displayed `npx stargazer new ...` command to create a real story.
- **Tailwind CSS / UI framework not working**: Ensure its Vite plugin or Astro integration is configured in `astro.config.*`; Stargazer preserves styling and UI framework integrations automatically.
