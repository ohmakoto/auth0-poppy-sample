import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Synthesizing a stack stages its Docker build context, which takes a few seconds.
  test: { testTimeout: 60_000, include: ['test/**/*.test.ts'] },
});
