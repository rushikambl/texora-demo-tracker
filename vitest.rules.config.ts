import { defineConfig } from 'vitest/config';

// Database rules tests need the Firestore emulator: npm run test:rules
export default defineConfig({ test: { environment: 'node', include: ['tests/rules/**/*.test.ts'], testTimeout: 20000 } });
