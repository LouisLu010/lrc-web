import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  test: {
    include: ['src/**/*.test.{ts,tsx}'],
    coverage: { provider: 'v8', include: ['src/lib/**/*.ts', 'src/hooks/**/*.ts'], exclude: ['src/lib/seed.ts', 'src/**/*.test.{ts,tsx}'], reporter: ['text', 'html'], reportsDirectory: '/tmp/lrc-qa/coverage', thresholds: { statements: 80, functions: 80, lines: 80 } },
  },
});
