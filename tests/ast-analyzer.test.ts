import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { analyzeAstroComponent, analyzeProjectComponents } from '../src/core/ast-analyzer.js';

describe('ast-analyzer', () => {
  it('detects component with zero Props declaration as ready (zero-prop)', () => {
    const src = `---\nconst label = 'Hello';\n---\n<div>{label}</div>`;
    const res = analyzeAstroComponent(src, '/proj/src/components/Badge.astro', '/proj');
    expect(res.isZeroProp).toBe(true);
    expect(res.requiredProps).toEqual([]);
  });

  it('treats optional properties and undefined unions as non-required', () => {
    const src = `---
interface Props {
  title?: string;
  count: number | undefined;
  subtitle?: string | null;
}
const { title = 'Default', count, subtitle } = Astro.props;
---
<div>{title}</div>`;
    const res = analyzeAstroComponent(src, '/proj/src/components/Header.astro', '/proj');
    expect(res.isZeroProp).toBe(true);
    expect(res.requiredProps).toEqual([]);
  });

  it('treats destructured defaults on required TS Props as zero-prop', () => {
    const src = `---
export interface Props {
  lang: 'pt' | 'en';
  variant: 'primary' | 'ghost';
  showcase: boolean;
}
const { lang = 'pt', variant = 'primary', showcase = false } = Astro.props;
---
<button>{lang} {variant} {showcase}</button>`;
    const res = analyzeAstroComponent(src, '/proj/src/components/Button.astro', '/proj');
    expect(res.isZeroProp).toBe(true);
    expect(res.requiredProps).toEqual([]);
  });

  it('detects required complex types accurately (ImageMetadata, CollectionEntry, Map)', () => {
    const src = `---
import type { ImageMetadata } from 'astro';
import type { CollectionEntry } from 'astro:content';
interface Props {
  desktopSrc: ImageMetadata;
  posts: CollectionEntry<'blog'>[];
  mapData: Map<string, string>;
  optionalFlag?: boolean;
}
const { desktopSrc, posts, mapData, optionalFlag = false } = Astro.props;
---
<div>{posts.length}</div>`;
    const res = analyzeAstroComponent(src, '/proj/src/components/MediaCards.astro', '/proj');
    expect(res.isZeroProp).toBe(false);
    expect(res.requiredProps).toEqual([
      { name: 'desktopSrc', type: 'ImageMetadata' },
      { name: 'posts', type: "CollectionEntry<'blog'>[]" },
      { name: 'mapData', type: 'Map<string, string>' },
    ]);
  });

  it('supports inline type assertion `Astro.props as { ... }` and renamed destructuring', () => {
    const src = `---
const { label: myLabel, href = '/', isExternal } = Astro.props as {
  label: string;
  href: string;
  isExternal: boolean;
};
---
<a href={href}>{myLabel}</a>`;
    const res = analyzeAstroComponent(src, '/proj/src/components/Link.astro', '/proj');
    expect(res.isZeroProp).toBe(false);
    expect(res.requiredProps).toEqual([
      { name: 'label', type: 'string' },
      { name: 'isExternal', type: 'boolean' },
    ]);
  });

  it('supports type alias intersections and local interface references', () => {
    const src = `---
interface BaseProps {
  id: string;
}
type Props = BaseProps & {
  title: string;
  optional?: number;
};
const { id = 'default-id', title } = Astro.props;
---
<div id={id}>{title}</div>`;
    const res = analyzeAstroComponent(src, '/proj/src/components/Panel.astro', '/proj');
    expect(res.isZeroProp).toBe(false);
    expect(res.requiredProps).toEqual([{ name: 'title', type: 'string' }]);
  });

  it('safely allows extending Astro HTMLAttributes while rejecting unresolved external types', () => {
    const safeSrc = `---
import type { HTMLAttributes } from 'astro/types';
interface Props extends HTMLAttributes<'div'> {
  title?: string;
}
---
<div></div>`;
    expect(analyzeAstroComponent(safeSrc, '/proj/src/components/Box.astro', '/proj').isZeroProp).toBe(true);

    const extSrc = `---
import type { ExternalProps } from '../types';
interface Props extends ExternalProps {
  extra?: boolean;
}
---
<div></div>`;
    const extRes = analyzeAstroComponent(extSrc, '/proj/src/components/ExtBox.astro', '/proj');
    expect(extRes.isZeroProp).toBe(false);
    expect(extRes.reason).toContain('ExternalProps');
  });

  it('flags untyped direct `Astro.props.foo` access without fallback as needing a story', () => {
    const src = `---
const title = Astro.props.title;
const fallback = Astro.props.subtitle ?? 'default';
---
<h1>{title}</h1>`;
    const res = analyzeAstroComponent(src, '/proj/src/components/Direct.astro', '/proj');
    expect(res.isZeroProp).toBe(false);
    expect(res.requiredProps).toEqual([{ name: 'title', type: 'unknown' }]);
  });

  it('ignores > characters inside JSX expressions (never breaks like old regex)', () => {
    const src = `---
interface Props {
  count?: number;
}
const { count = 0 } = Astro.props;
---
{count > 0 && <span>{count}</span>}`;
    const res = analyzeAstroComponent(src, '/proj/src/components/Counter.astro', '/proj');
    expect(res.isZeroProp).toBe(true);
    expect(res.requiredProps).toEqual([]);
  });

  it('detects discriminated union of parenthesized intersections as requiring a story', () => {
    const src = `---
import type { ImageMetadata } from 'astro';
type Props =
  | ({ alt: string; src: ImageMetadata | string } & { desktopSrc?: never; mobileSrc?: never })
  | ({ alt: string; desktopSrc: ImageMetadata; mobileSrc: ImageMetadata } & { src?: never });
const props = Astro.props as Props;
---
<img alt={props.alt} />`;
    const res = analyzeAstroComponent(src, '/proj/src/components/images/SiteImage.astro', '/proj');
    expect(res.isZeroProp).toBe(false);
    expect(res.requiredProps).toEqual([
      { name: 'alt', type: 'string' },
      { name: 'src', type: 'ImageMetadata | string' },
    ]);
  });

  it('treats union Props as zero-prop when at least one branch requires zero props', () => {
    const src = `---
type Props = { id: string } | { fallback?: string };
const props = Astro.props as Props;
---
<div>{props ? 'ok' : ''}</div>`;
    const res = analyzeAstroComponent(src, '/proj/src/components/ui/FlexibleBox.astro', '/proj');
    expect(res.isZeroProp).toBe(true);
    expect(res.requiredProps).toEqual([]);
  });

  it('detects inline type assertion on `const props = Astro.props as { ... }`', () => {
    const src = `---
const props = Astro.props as {
  title: string;
  subtitle?: string;
};
---
<h1>{props.title}</h1>`;
    const res = analyzeAstroComponent(src, '/proj/src/components/sections/Hero.astro', '/proj');
    expect(res.isZeroProp).toBe(false);
    expect(res.requiredProps).toEqual([{ name: 'title', type: 'string' }]);
  });

  it('flags untyped destructuring from `Astro.props` without defaults as needing a story', () => {
    const src = `---
const { image, alt = '' } = Astro.props;
---
<img src={image} alt={alt} />`;
    const res = analyzeAstroComponent(src, '/proj/src/components/blog/TextMedia.astro', '/proj');
    expect(res.isZeroProp).toBe(false);
    expect(res.requiredProps).toEqual([{ name: 'image', type: 'unknown' }]);
  });

  it('promotes components whose only required props are provided via explicit config.defaultProps', () => {
    const src = `---
import type { Lang } from '../i18n';
interface Props { lang: Lang; }
const { lang } = Astro.props;
---
<div>{lang}</div>`;
    const promoted = analyzeAstroComponent(src, '/proj/src/components/About.astro', '/proj', 'src/components', {
      lang: 'en',
      unused: 'x',
    });
    expect(promoted.isZeroProp).toBe(true);
    expect(promoted.requiredProps).toEqual([]);
    expect(promoted.matchedDefaultProps).toEqual({ lang: 'en' });

    const partialSrc = `---
import type { Lang } from '../i18n';
interface Props { lang: Lang; title: string; }
const { lang, title } = Astro.props;
---
<div>{lang} {title}</div>`;
    const partial = analyzeAstroComponent(
      partialSrc,
      '/proj/src/components/Heading.astro',
      '/proj',
      'src/components',
      { lang: 'en' }
    );
    expect(partial.isZeroProp).toBe(false);
    expect(partial.requiredProps).toEqual([{ name: 'title', type: 'string' }]);
    expect(partial.matchedDefaultProps).toBeUndefined();

    const pureZero = analyzeAstroComponent(
      `---\n---\n<span>Static</span>`,
      '/proj/src/components/Badge.astro',
      '/proj',
      'src/components',
      { lang: 'en' }
    );
    expect(pureZero.isZeroProp).toBe(true);
    expect(pureZero.matchedDefaultProps).toBeUndefined();
  });

  it('scans directory skipping covered components from needsStory and keeping zero-props', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sg-ast-scan-'));
    try {
      mkdirSync(join(dir, 'src/components/ui'), { recursive: true });
      mkdirSync(join(dir, 'src/components/seo'), { recursive: true });
      writeFileSync(join(dir, 'src/components/ui/OrphanBadge.astro'), `---\n---\n<span>OK</span>`);
      writeFileSync(join(dir, 'src/components/ui/CoveredZero.astro'), `---\n---\n<span>Covered</span>`);
      writeFileSync(
        join(dir, 'src/components/ui/CoveredCard.astro'),
        `---\ninterface Props { title: string }\nconst { title } = Astro.props;\n---\n<div>{title}</div>`
      );
      writeFileSync(
        join(dir, 'src/components/ui/UncoveredModal.astro'),
        `---\ninterface Props { heading: string }\nconst { heading } = Astro.props;\n---\n<div>{heading}</div>`
      );
      writeFileSync(join(dir, 'src/components/seo/SeoHead.astro'), `---\ninterface Props { title: string }\n---\n`);

      const covered = new Set(['src/components/ui/CoveredCard.astro', 'src/components/ui/CoveredZero.astro']);
      const { zeroProps, needsStory } = analyzeProjectComponents(dir, {}, covered);

      expect(zeroProps.map((z) => z.name)).toEqual(['OrphanBadge']);
      expect(needsStory.map((n) => n.name)).toEqual(['UncoveredModal']);
      expect(needsStory[0].requiredProps).toEqual([{ name: 'heading', type: 'string' }]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('keeps required props with empty defensive defaults as needsStory while allowing meaningful defaults or optional props', () => {
    const reqEmpty = `---
export interface FaqItem { q: string; a: string; }
export interface Props { items: FaqItem[]; }
const { items = [] } = Astro.props;
---
{items.length === 0 ? null : <div>{items.length}</div>}`;
    const resReq = analyzeAstroComponent(reqEmpty, '/proj/src/components/ContentFaq.astro', '/proj');
    expect(resReq.isZeroProp).toBe(false);
    expect(resReq.requiredProps).toEqual([{ name: 'items', type: 'FaqItem[]' }]);

    const optEmpty = `---
export interface FaqItem { q: string; a: string; }
export interface Props { items?: FaqItem[]; }
const { items = [] } = Astro.props;
---
<div>{items.length}</div>`;
    const resOpt = analyzeAstroComponent(optEmpty, '/proj/src/components/OptionalFaq.astro', '/proj');
    expect(resOpt.isZeroProp).toBe(true);
    expect(resOpt.requiredProps).toEqual([]);

    const meaningful = `---
export interface Props { contextName: string; }
const { contextName = 'the market' } = Astro.props;
---
<div>{contextName}</div>`;
    const resMeaningful = analyzeAstroComponent(meaningful, '/proj/src/components/UrgencyStats.astro', '/proj');
    expect(resMeaningful.isZeroProp).toBe(true);
    expect(resMeaningful.requiredProps).toEqual([]);
  });

  it('tracks acceptsLocaleProp when component declares or destructures localeProp', () => {
    const optLang = analyzeAstroComponent(
      `---\ninterface Props { lang?: 'en' | 'pt'; }\nconst { lang = 'en' } = Astro.props;\n---\n<div>{lang}</div>`,
      '/proj/src/components/OptBanner.astro',
      '/proj',
      'src/components',
      undefined,
      'lang'
    );
    expect(optLang.isZeroProp).toBe(true);
    expect(optLang.acceptsLocaleProp).toBe(true);

    const reqLangPromoted = analyzeAstroComponent(
      `---\ninterface Props { lang: 'en' | 'pt'; }\nconst { lang } = Astro.props;\n---\n<div>{lang}</div>`,
      '/proj/src/components/ReqBanner.astro',
      '/proj',
      'src/components',
      { lang: 'en' },
      'lang'
    );
    expect(reqLangPromoted.isZeroProp).toBe(true);
    expect(reqLangPromoted.acceptsLocaleProp).toBe(true);

    const noLang = analyzeAstroComponent(
      `---\n---\n<span>Static</span>`,
      '/proj/src/components/Pure.astro',
      '/proj',
      'src/components',
      undefined,
      'lang'
    );
    expect(noLang.acceptsLocaleProp).toBeUndefined();
  });

  it('hardens AST classification: filters style/script-only files, untyped empty arrays, as any spread, and parenthesized fallbacks', () => {
    // 1. Fixed parent.parent bug: Astro.props.title.trim() + '!' stays required
    const chainedRes = analyzeAstroComponent(
      `---\nconst text = Astro.props.title.trim() + '!';\n---\n<h1>{text}</h1>`,
      '/proj/src/components/Chained.astro',
      '/proj'
    );
    expect(chainedRes.isZeroProp).toBe(false);
    expect(chainedRes.requiredProps).toEqual([{ name: 'title', type: 'unknown' }]);

    // 2. Untyped empty array default: const { blocks = [] } = Astro.props -> needsStory
    const emptyArrRes = analyzeAstroComponent(
      `---\nconst { blocks = [] } = Astro.props;\n---\n<div>{blocks.length}</div>`,
      '/proj/src/components/Section2.astro',
      '/proj'
    );
    expect(emptyArrRes.isZeroProp).toBe(false);
    expect(emptyArrRes.requiredProps).toEqual([{ name: 'blocks', type: 'unknown' }]);

    // 3. const props = Astro.props as any -> tracks acceptsLocaleProp & flags {...props} spread
    const asAnyForm = analyzeAstroComponent(
      `---\nconst props = Astro.props as any;\nconst lang = props.lang ?? 'en';\n---\n<form data-lang={lang}></form>`,
      '/proj/src/components/ContactForm.astro',
      '/proj',
      'src/components',
      undefined,
      'lang'
    );
    expect(asAnyForm.isZeroProp).toBe(true);
    expect(asAnyForm.acceptsLocaleProp).toBe(true);

    const spreadWrapper = analyzeAstroComponent(
      `---\nconst props = Astro.props;\n---\n<Inner {...props} />`,
      '/proj/src/components/InlineVideoPlayer.astro',
      '/proj'
    );
    expect(spreadWrapper.isZeroProp).toBe(false);
    expect(spreadWrapper.reason).toContain('spread');

    // 4. Opt-in previewPrimitives safely synthesizes primitives while rejecting src/href/id
    const safePrim = analyzeAstroComponent(
      `---\ninterface Props { heading: string; count: number; tone: 'info' | 'warn'; }\nconst { heading, count, tone } = Astro.props;\n---\n<div>{heading} {count} {tone}</div>`,
      '/proj/src/components/Metric.astro',
      '/proj',
      'src/components',
      undefined,
      'lang',
      true
    );
    expect(safePrim.isZeroProp).toBe(true);
    expect(safePrim.syntheticProps).toBe(true);
    expect(safePrim.matchedDefaultProps).toEqual({ heading: 'Sample heading', count: 42, tone: 'info' });

    const unsafePrim = analyzeAstroComponent(
      `---\ninterface Props { videoSrc: string; label: string; }\nconst { videoSrc, label } = Astro.props;\n---\n<video src={videoSrc}>{label}</video>`,
      '/proj/src/components/Video.astro',
      '/proj',
      'src/components',
      undefined,
      'lang',
      true
    );
    expect(unsafePrim.isZeroProp).toBe(false);
    expect(unsafePrim.syntheticProps).toBeUndefined();
  });

  it('skips non-visual style/script-only files and assigns category-prefixed collision slugs', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sg-harden-scan-'));
    try {
      mkdirSync(join(dir, 'src/components/ui'), { recursive: true });
      mkdirSync(join(dir, 'src/components/blog/sections'), { recursive: true });
      mkdirSync(join(dir, 'src/components/destinations/sections'), { recursive: true });

      writeFileSync(
        join(dir, 'src/components/ui/Cursor.astro'),
        `---\n---\n<style is:global>.cursor{}</style><script>console.log(1);</script>`
      );
      writeFileSync(join(dir, 'src/components/blog/sections/Section2.astro'), `---\n---\n<section>Blog</section>`);
      writeFileSync(
        join(dir, 'src/components/destinations/sections/Section2.astro'),
        `---\n---\n<section>Dest</section>`
      );

      const { zeroProps, needsStory } = analyzeProjectComponents(dir, {});
      expect(needsStory).toEqual([]);
      expect(zeroProps.map((z) => z.slug)).toEqual([
        'blog-sections-section2',
        'destinations-sections-section2',
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
