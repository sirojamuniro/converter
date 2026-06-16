import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    testTimeout: 60_000, // ffmpeg integration tests are slow
    hookTimeout: 60_000,
  },
});
