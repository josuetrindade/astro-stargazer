import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { initStargazer, scaffoldStory } from '../src/index.js';

describe('cli scaffolding helpers', () => {
  it('initStargazer creates Canvas.astro detecting nested CSS and lang/dir props, plus stargazer.config.ts', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sg-init-'));
    try {
      mkdirSync(join(dir, 'src/styles'), { recursive: true });
      mkdirSync(join(dir, 'src/css/sections'), { recursive: true });
      mkdirSync(join(dir, 'public'), { recursive: true });
      writeFileSync(join(dir, 'src/styles/app.css'), 'body { color: red; }');
      writeFileSync(join(dir, 'src/css/sections/hero.css'), '.hero { display: grid; }');
      writeFileSync(join(dir, 'public/theme.css'), ':root { --x: 1; }');

      const res = await initStargazer({ root: dir, yes: true });
      expect(res.createdFiles).toEqual(['stargazer/Canvas.astro', 'stargazer.config.ts']);

      const canvas = readFileSync(join(dir, 'stargazer/Canvas.astro'), 'utf-8');
      expect(canvas).toContain("import '../src/styles/app.css'");
      expect(canvas).toContain("import '../src/css/sections/hero.css'");
      expect(canvas).toContain('lang = \'en\'');
      expect(canvas).toContain('dir = \'ltr\'');
      expect(canvas).toContain('href="/theme.css"');
      expect(existsSync(join(dir, 'stargazer.config.ts'))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('scaffoldStory generates a typed .story.astro file next to an existing component', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sg-new-'));
    try {
      mkdirSync(join(dir, 'src/components/hero'), { recursive: true });
      writeFileSync(
        join(dir, 'src/components/hero/Banner.astro'),
        `---\ninterface Props { heading: string; active: boolean }\nconst { heading, active } = Astro.props;\n---\n<h1>{heading}</h1>`
      );

      const res = await scaffoldStory('src/components/hero/Banner.astro', { root: dir });
      expect(res.storyPath).toBe('src/components/hero/Banner.story.astro');
      const storyContent = readFileSync(join(dir, res.storyPath), 'utf-8');
      expect(storyContent).toContain("import Banner from './Banner.astro';");
      expect(storyContent).toContain('heading="Sample heading"');
      expect(storyContent).toContain('active={true}');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
