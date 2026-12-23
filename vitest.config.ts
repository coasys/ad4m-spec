import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/*/test/**/*.test.ts', 'packages/*/src/**/*.test.ts'],
    // The AD4M_REAL lane spawns an executor per minted tenant (~3s each).
    // Its files share one executor, so they run one after the other.
    fileParallelism: process.env.AD4M_REAL !== '1',
    testTimeout: process.env.AD4M_REAL === '1' ? 90_000 : 5_000,
  },
});
