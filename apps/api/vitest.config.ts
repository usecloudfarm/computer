import { defineConfig, mergeConfig } from "vitest/config";
import baseConfig from "../../vitest.config.js";

/**
 * The drive's path rules and its bucket logic, which are plain TypeScript and
 * run under Node. Everything else in this app needs a binding — D1, R2, a
 * Durable Object — and is exercised against the running Worker instead.
 */
export default mergeConfig(baseConfig, defineConfig({ test: { exclude: ["**/node_modules/**"] } }));
