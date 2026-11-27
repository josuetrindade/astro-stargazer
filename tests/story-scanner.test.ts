import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { discoverStories, extractVariantsFromTemplate } from '../src/core/story-scanner.js';

describe('story-scanner', () => {
  it('extracts variants while ignoring commented-out Variant tags', () => {
    const tpl = `
<Story>
  <!-- <Variant name="CommentedOut"><Card /></Variant> -->
  <Variant name="Primary"><Btn variant="primary" /></Variant>
  <Variant name={'Secondary'}><Btn variant="secondary" /></Variant>
  <Variant name="Primary"><Btn duplicate /></Variant>
</Story>`;
    expect(extractVariantsFromTemplate(tpl)).toEqual(['Primary', 'Secondary']);
  });

  it('discovers .story.astro and .stargazer.astro files with metadata and covered component tracking', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sg-stories-'));
    try {
      mkdirSync(join(dir, 'src/components/ui'), { recursive: true });
      mkdirSync(join(dir, 'src/stories'), { recursive: true });

      writeFileSync(join(dir, 'src/components/ui/Button.astro'), '<button><slot /></button>');
      writeFileSync(
        join(dir, 'src/components/ui/Button.story.astro'),
        `---
import { Story, Variant } from 'astro-stargazer/components';
import Button from './Button.astro';

export const stargazer = {
  title: 'UI / Primary Button',
  description: 'Interactive action trigger',
  bodyClass: 'theme-surface',
  layout: 'centered',
  order: 1,
};
---
<Story>
  <Variant name="Default"><Button>Click</Button></Variant>
  <Variant name="Disabled"><Button disabled>Wait</Button></Variant>
</Story>`
      );

      writeFileSync(
        join(dir, 'src/stories/Custom.stargazer.astro'),
        `---
import { Story } from 'astro-stargazer/components';
---
<Story><p>Single story</p></Story>`
      );

      const { stories, coveredComponents } = await discoverStories(dir, {});
      expect(stories).toHaveLength(2);
      expect(stories[0]).toMatchObject({
        name: 'Primary Button',
        category: 'UI',
        description: 'Interactive action trigger',
        bodyClass: 'theme-surface',
        layout: 'centered',
        order: 1,
        variants: ['Default', 'Disabled'],
      });
      expect(coveredComponents.has('src/components/ui/Button.astro')).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('honors custom config.stories globs outside default src/ and stargazer/ roots', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sg-custom-stories-'));
    try {
      mkdirSync(join(dir, 'packages/ui'), { recursive: true });
      mkdirSync(join(dir, 'src/ignored'), { recursive: true });
      writeFileSync(
        join(dir, 'packages/ui/Chip.story.astro'),
        `---\nexport const stargazer = { title: 'UI / Chip' };\n---\n<div>Chip</div>`
      );
      writeFileSync(
        join(dir, 'src/ignored/Skip.story.astro'),
        `---\nexport const stargazer = { title: 'Skip / Ignored' };\n---\n<div>Skip</div>`
      );

      const { stories } = await discoverStories(dir, { stories: ['packages/ui/**/*.story.astro'] });
      expect(stories.map((s) => s.name)).toEqual(['Chip']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
