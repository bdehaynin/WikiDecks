import path from 'node:path';

import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

/**
 * Vitest configuration.
 *
 * Mirrors the `@/* → ./src/*` path alias from `tsconfig.json` so route
 * handlers (which import `@/lib/...`) can be unit-tested directly. Without
 * this, only relative-import modules are testable.
 *
 * JSX compiles through the React plugin (the tsconfig keeps `jsx:
 * preserve` for Next, so component tests cannot rely on esbuild alone).
 * Component tests opt into jsdom with a `// @vitest-environment jsdom`
 * pragma — the config stays environment-agnostic on purpose, so the
 * default node pool keeps running the pure-logic suites.
 */
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    setupFiles: ['./vitest.setup.ts'],
  },
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
});
