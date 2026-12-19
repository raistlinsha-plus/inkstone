import { defineConfig, mergeConfig } from "vitest/config";
import vite from "./vite.config.ts";
// Product suites only: archived checkouts and Node's tooling runner are separate gates.
export default mergeConfig(
  vite,
  defineConfig({
    test: {
      include: ["src/**/*.test.{ts,tsx}"],
      // CPU contention on hosted Mac runners can take multi-view DOM flows
      // past five seconds. Keep local feedback and explicit timeouts intact.
      testTimeout: process.env.CI ? 15_000 : 5_000,
    },
  }),
);
