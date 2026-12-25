import { defineVitestConfig } from "@nuxt/test-utils/config";

export default defineVitestConfig({
  test: {
    include: ["tests/nuxt/**/*.test.ts"],
    setupFiles: ["tests/nuxt/setup.ts"],
    environment: "nuxt",
  },
});
