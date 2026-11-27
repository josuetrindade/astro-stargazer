import { describe, it, expect } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { restoreCssReferencedAssets } from '../src/core/stargazer-integration.js';

describe('stargazer-integration asset restoration', () => {
  it('restores un-suffixed hashed image assets referenced in CSS/HTML from their largest transformed sibling', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sg-asset-restore-'));
    try {
      const assetsDir = join(dir, '_astro');
      mkdirSync(assetsDir, { recursive: true });
      writeFileSync(
        join(assetsDir, 'shell.abc123.css'),
        'body { background-image: url("/_astro/kvbe-paper-light.MNOrLY41.webp"); }'
      );
      writeFileSync(join(assetsDir, 'kvbe-paper-light.MNOrLY41_small.webp'), 'small');
      writeFileSync(join(assetsDir, 'kvbe-paper-light.MNOrLY41_Z1AEhpm.webp'), 'largest-variant-bytes');
      writeFileSync(join(assetsDir, 'unreferenced-img.XYZ123_abc.webp'), 'unused');

      const restored = restoreCssReferencedAssets(dir, '_astro');

      expect(restored).toEqual(['kvbe-paper-light.MNOrLY41.webp']);
      expect(existsSync(join(assetsDir, 'kvbe-paper-light.MNOrLY41.webp'))).toBe(true);
      expect(readFileSync(join(assetsDir, 'kvbe-paper-light.MNOrLY41.webp'), 'utf-8')).toBe(
        'largest-variant-bytes'
      );
      expect(existsSync(join(assetsDir, 'unreferenced-img.XYZ123.webp'))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
