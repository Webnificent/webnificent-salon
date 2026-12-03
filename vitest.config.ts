import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    environment: "node",
    globalSetup: ["./tests/global-setup.ts"],
    fileParallelism: false,
    testTimeout: 20000,
    env: {
      NODE_ENV: "test",
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgres://wn_owner:wn_owner_dev@localhost:5432/webnificent_test",
      APP_DATABASE_URL: process.env.TEST_APP_DATABASE_URL ?? "postgres://wn_app:wn_app_dev@localhost:5432/webnificent_test",
      SESSION_SECRET: "test-secret-test-secret-test-secret",
      APP_URL: "http://localhost:3000",
      STRIPE_SECRET_KEY: "",
    },
  },
});
