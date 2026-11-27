# ✦ Astro Stargazer v2.0

> **Status: Archived (Read-Only)**
> This repository has been archived and is no longer actively maintained. It remains public as an engineering reference and portfolio project showcasing an isolated native `.astro` component workshop with TypeScript AST prop analysis and static builds.

> An isolated native `.astro` component workshop for Astro 5, 6, and 7.

Build and inspect Astro components in complete isolation using real `.story.astro` files, a clean `stargazer/Canvas.astro` shell, multi-viewport simulation, instant variant switching, and zero-config static HTML builds.

![Astro](https://img.shields.io/badge/astro-%5E5%20%7C%7C%20%5E6%20%7C%7C%20%5E7-ff5d01)
![Node](https://img.shields.io/badge/node-%3E%3D20.0.0-brightgreen)
![License](https://img.shields.io/badge/license-MIT-blue)

![Stargazer Demo](https://raw.githubusercontent.com/webxtekstudio/astro-stargazer/main/assets/demo.gif)

---

## Why Stargazer v2?

Previous zero-config fuzzers tried to invent fake prop values, wrap full page layouts (leaking site navbars and footers), and inject routes into your production `astro.config.mjs` (colliding with SSR adapters, i18n middleware, and `trailingSlash` rules).

**Stargazer v2 fixes that at the architecture level:**

- **Isolated CLI Workshop (`npx stargazer`)**: Runs its own sandboxed `.stargazer/src` Astro instance on port `4333` — completely separate from your `astro.config.mjs`, pages, middleware, and production adapters. Never run `npx astro add astro-stargazer`.
- **Clean Canvas Shell (`stargazer/Canvas.astro`)**: Renders global CSS resets, Tailwind, custom properties, and Astro `<Font />` assets without full-site navbars, cookie banners, or footers.
- **Native `.story.astro` Format**: Write real `.astro` stories with `<Story>` and `<Variant>`. Use `getCollection()`, `ImageMetadata`, `<Image>`, named `<slot>`s, `Map`/`Set`, and real TypeScript types naturally.
- **Honest TypeScript AST Analyzer**: Components with zero required props (`autoZeroProp: true`) preview automatically. Components with required typed props appear in **Requires a Story** with a ready-to-run `npx stargazer new ...` scaffold command — zero broken mock data.
- **100% Static Workshop Builds**: Run `npx stargazer build` to emit pure static HTML/CSS/JS deployable to Cloudflare Pages, Netlify, Vercel, or GitHub Pages alongside your site.

---

## Quick Start

### 1. Install as a dev dependency

```bash
npm install -D astro-stargazer
```

> Do not add `stargazer()` to `astro.config.mjs`. Stargazer runs standalone via CLI.

### 2. Initialize your Canvas & config

```bash
npx stargazer init
```

This creates:
- `stargazer/Canvas.astro` (pre-wired with CSS imports discovered in `src/styles/` or `src/css/`)
- `stargazer.config.ts`

### 3. Launch the workshop

```bash
npx stargazer
```

Open **`http://127.0.0.1:4333/`** in your browser.

---

## Writing Stories (`.story.astro`)

Place `*.story.astro` or `*.stargazer.astro` files next to your components or inside a dedicated folder:

```astro
---
// src/components/ui/AlertBox.story.astro
import { Story, Variant } from 'astro-stargazer/components';
import AlertBox from './AlertBox.astro';

export const stargazer = {
  title: 'UI / AlertBox',
  description: 'Semantic notification states',
  bodyClass: 'surface-card',
  layout: 'padded', // 'padded' | 'fullscreen' | 'centered'
};
---

<Story>
  <Variant name="Success">
    <AlertBox tone="ok" text="Changes saved cleanly." />
  </Variant>
  <Variant name="Warning" description="High-attention banner">
    <AlertBox tone="warn" text="Review configuration before deploying." />
  </Variant>
</Story>
```

Want to scaffold one quickly from TypeScript props? Run:

```bash
npx stargazer new src/components/ui/AlertBox.astro
```

Stargazer uses the TypeScript compiler API to extract required props and emits `src/components/ui/AlertBox.story.astro` with typed `TODO` placeholders.

### Using Content Collections, Images & Slots

Because stories are authentic `.astro` components compiled by Vite/Astro inside your project root:

```astro
---
import { Story, Variant } from 'astro-stargazer/components';
import { getCollection } from 'astro:content';
import BlogCards from './BlogCards.astro';
import heroImg from '../../assets/hero.webp';

const posts = await getCollection('blog');

export const stargazer = {
  title: 'Blog / BlogCards',
};
---

<Story layout="fullscreen">
  <Variant name="Latest Posts">
    <BlogCards posts={posts.slice(0, 3)} cover={heroImg}>
      <span slot="badge">Featured</span>
    </BlogCards>
  </Variant>
</Story>
```

---

## CLI Commands

```bash
# Create stargazer/Canvas.astro and stargazer.config.ts
npx stargazer init [--root .] [--yes]

# Start isolated dev workshop (defaults to http://127.0.0.1:4333/)
npx stargazer [dev] [--port 4333] [--host 127.0.0.1] [--base /] [--root .]

# Scaffold a typed *.story.astro file for a component
npx stargazer new src/components/Card.astro [--root .]

# Build static HTML/CSS/JS workshop
npx stargazer build [--out dist-stargazer] [--base /] [--root .]
```

To embed a static workshop under `/demo` inside an existing static site build (e.g. Cloudflare Pages):

```json
{
  "scripts": {
    "build": "astro build && stargazer build --base /demo --out dist/demo"
  }
}
```

---

## Configuration Reference (`stargazer.config.ts`)

| Option | Type | Default | Description |
|---|---|---|---|
| `title` | `string` | `package.json` `name` | Custom title displayed in the Workshop index |
| `canvas` | `string` | `./stargazer/Canvas.astro` | Default clean Canvas wrapper component |
| `canvases` | `Record<string, string>` | — | Named Canvas shells selectable via `stargazer.canvas` |
| `defaultCanvas` | `string` | `'default'` | Key in `canvases` applied by default |
| `componentsDir` | `string` | `'src/components'` | Directory scanned for zero-prop components |
| `autoZeroProp` | `boolean` | `true` | Auto-preview components with zero required props |
| `defaultProps` | `Record<string, unknown>` | `{}` | Explicit props injected when auto-previewing matching components |
| `locales` | `Array<string \| LocaleOption> \| LocalesConfig` | — | Opt-in toolbar language & automatic RTL switcher (`['en', 'pt', 'ar']`) |
| `previewPrimitives` | `boolean` | `false` | Opt-in synthetic primitive preview for simple `string`/`number`/`boolean` props |
| `exclude` | `string[]` | `['src/components/seo', 'src/components/analytics']` | Path prefixes excluded from component auto-discovery |
| `stories` | `string[]` | `['src/**/*.story.astro']` | Story discovery roots (`src/` and `stargazer/` by default) |
| `darkMode` | `DarkModeConfig \| false` | `{ method: 'data-theme', dark: 'dark', light: 'light', target: 'html' }` | Light/dark canvas synchronization |
| `base` | `string` | `'/'` | URL base path for the workshop UI |
| `outDir` | `string` | `'dist-stargazer'` | Output directory for `npx stargazer build` |
| `port` | `number` | `4333` | Dev server port |
| `logoHref` | `string` | `'/'` | Link destination when clicking the Stargazer brand logo |
| `navLinks` | `NavLink[]` | `[]` | Extra top-bar navigation links |

---

## Upgrading from v1.x to v2.0.0

1. Remove `stargazer()` from `astro.config.mjs` (along with any `isStargazerPath` middleware exclusions or `buildable` flags).
2. Remove `stargazer` packages from production `dependencies` if only needed during development (`npm install -D astro-stargazer`).
3. Run `npx stargazer init` to create a clean `stargazer/Canvas.astro` shell (copy only global styles/fonts from your `Layout.astro` — omit Navbar and Footer).
4. Replace old `stargazer.config.ts` fields (`mode`, `components`, `layouts`, `defaultLayout`, `layoutMap`, `layoutProps`, `scanDir`, `defaults`, `buildable`) with `canvas`, `canvases`, `componentsDir`, `autoZeroProp`, and native `*.story.astro` files using `npx stargazer new`.

---

## Compatibility & Requirements

- **Node.js**: `>= 20.0.0`
- **Astro**: `^5.0.0 || ^6.0.0 || ^7.0.0`
- Works cleanly alongside `@astrojs/cloudflare`, `@astrojs/vercel`, `@astrojs/netlify`, `output: 'server'`, strict `i18n` middleware, `trailingSlash: 'always'`, Tailwind CSS, Astro Fonts API, and Astro Content Collections.

---

## Documentation & Live Demo

- Full Documentation: [astro-stargazer.pages.dev/documentation](https://astro-stargazer.pages.dev/documentation) or local [`DOCUMENTATION.md`](./DOCUMENTATION.md)
- Live Interactive Workshop: [astro-stargazer.pages.dev/demo](https://astro-stargazer.pages.dev/demo)

---

## License

MIT — [Webxtek](https://webxtek.com)
