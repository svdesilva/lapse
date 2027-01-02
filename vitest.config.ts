import { defineConfig } from "vitest/config";

// site/test runs under node --test against the built bundle (npm run site:test).
export default defineConfig({ test: { include: ["test/**/*.test.ts"] } });
