import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    exclude: ['tests/e2e/**'],
    fileParallelism: false,
    pool: 'forks',
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary'],
      include: ['src/**/*.ts'],
      exclude: [
        'src/cli.ts',
        'src/checks/web-experience.ts',
        'src/checks/semantic-review.ts',
        'src/checks/supply-chain.ts',
        'src/core/openai-client.ts',
        'src/repair/openai-repair.ts',
        'src/repair/loop.ts',
      ],
      thresholds: {
        lines: 70,
        functions: 70,
        statements: 70,
        branches: 60,
      },
    },
  },
});
