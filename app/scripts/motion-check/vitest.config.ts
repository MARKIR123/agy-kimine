import { defineConfig } from 'vitest/config';
export default defineConfig({ test: { include: ['scripts/motion-check/*.probe.ts'], testTimeout: 120_000 } });
