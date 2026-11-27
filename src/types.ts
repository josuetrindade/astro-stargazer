export type CanvasLayoutMode = 'padded' | 'fullscreen' | 'centered';

export interface DarkModeConfig {
  method?: 'attribute' | 'class' | 'data-theme';
  attribute?: string;
  target?: string;
  dark?: string;
  light?: string;
}

export interface NavLink {
  label: string;
  href: string;
  target?: '_blank' | '_self';
  highlight?: boolean;
}

export interface LocaleOption {
  code: string;
  label?: string;
  dir?: 'ltr' | 'rtl';
}

export interface LocalesConfig {
  list: Array<string | LocaleOption>;
  default?: string;
  prop?: string;
}

export interface NormalizedLocale {
  code: string;
  label: string;
  dir: 'ltr' | 'rtl';
}

export interface StargazerConfig {
  /** Custom globs to search for *.story.astro / *.stargazer.astro files */
  stories?: string[];
  /** Directory scanned for zero-prop components when autoZeroProp is enabled */
  componentsDir?: string;
  /** Automatically preview components with zero required props (default: true) */
  autoZeroProp?: boolean;
  /** Explicit default props injected when auto-previewing matching components (e.g. `{ lang: 'en' }`) */
  defaultProps?: Record<string, unknown>;
  /** Opt-in locale switcher & RTL preview configuration */
  locales?: Array<string | LocaleOption> | LocalesConfig;
  /** Opt-in safe synthetic primitive props for components requiring only simple primitives */
  previewPrimitives?: boolean;
  /** Relative path prefixes or patterns to exclude from component auto-discovery */
  exclude?: string[];
  /** Path to default clean Canvas layout wrapper (auto-detects ./stargazer/Canvas.astro) */
  canvas?: string;
  /** Named Canvas wrappers selectable per-story */
  canvases?: Record<string, string>;
  /** Key from `canvases` used as default */
  defaultCanvas?: string;
  /** URL base path for Stargazer UI (default: '/stargazer' in dev, '/' in static build) */
  base?: string;
  /** Output directory for `npx stargazer build` (default: 'dist-stargazer') */
  outDir?: string;
  /** Default dev server port (default: 4333) */
  port?: number;
  /** Dark mode toggle synchronization inside preview iframes */
  darkMode?: DarkModeConfig | false;
  /** Custom title displayed in the Observatory */
  title?: string;
  /** Link target when clicking the Stargazer brand mark */
  logoHref?: string;
  /** Extra top-bar navigation links */
  navLinks?: NavLink[];
}

export interface StoryMeta {
  title?: string;
  description?: string;
  category?: string;
  canvas?: string;
  bodyClass?: string;
  layout?: CanvasLayoutMode;
  order?: number;
}

export interface DiscoveredStory {
  kind: 'story';
  slug: string;
  name: string;
  title: string;
  description?: string;
  category: string;
  filePath: string; // e.g. 'src/components/ui/Button.story.astro'
  canvasKey?: string;
  canvasPath?: string;
  bodyClass?: string;
  layout: CanvasLayoutMode;
  order: number;
  variants: string[];
}

export interface ZeroPropComponent {
  kind: 'auto';
  slug: string;
  name: string;
  category: string;
  filePath: string; // e.g. 'src/components/Banner.astro'
  defaultProps?: Record<string, unknown>;
  acceptsLocaleProp?: boolean;
  syntheticProps?: boolean;
  canvasKey?: string;
  canvasPath?: string;
}

export interface RequiredPropInfo {
  name: string;
  type: string;
}

export interface NeedsStoryComponent {
  kind: 'needs-story';
  slug: string;
  name: string;
  category: string;
  filePath: string;
  requiredProps: RequiredPropInfo[];
  reason?: string;
}

export interface CategorySummary {
  slug: string;
  name: string;
  storyCount: number;
  autoCount: number;
  totalPreviewable: number;
}

export interface StargazerRegistry {
  version: string;
  projectTitle: string;
  basePath: string;
  isBuild: boolean;
  hasUserCanvas: boolean;
  canvases: Record<string, string>;
  defaultCanvas: string;
  locales: NormalizedLocale[];
  defaultLocale?: string;
  localeProp: string;
  config: StargazerConfig;
  stories: DiscoveredStory[];
  zeroProps: ZeroPropComponent[];
  needsStory: NeedsStoryComponent[];
  categories: CategorySummary[];
}

export function defineConfig(config: StargazerConfig): StargazerConfig {
  return config;
}
