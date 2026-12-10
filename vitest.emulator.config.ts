import { defineConfig } from 'vitest/config';

// Rules and Cloud Functions tests. Run through `firebase emulators:exec`
// (see npm run test:emulators), which sets the *_EMULATOR_HOST variables.
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    testTimeout: 30_000,
    hookTimeout: 30_000,
    fileParallelism: false,
  },
});
