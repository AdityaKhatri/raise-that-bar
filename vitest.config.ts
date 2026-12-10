import { defineConfig } from 'vitest/config';

// Unit tests. Emulator tests live in tests/ and use vitest.emulator.config.ts.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
  },
});
