import { defineConfig } from 'tsup';

export default defineConfig({
  entry: [
    'src/index.ts',
    'src/cli.ts',
    'src/types.ts',
    'src/core/ast-analyzer.ts',
    'src/core/story-scanner.ts',
    'src/core/config-loader.ts',
    'src/core/wrapper-generator.ts',
    'src/core/stargazer-integration.ts',
  ],
  format: ['esm'],
  dts: true,
  clean: true,
  external: ['astro', 'vite', 'typescript', 'astro/config'],
  outDir: 'dist',
  splitting: false,
  sourcemap: false,
  treeshake: true,
});
