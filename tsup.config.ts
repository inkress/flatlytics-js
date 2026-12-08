import { defineConfig } from "tsup";

const shared = {
  dts: true,
  clean: false,
  minify: true,
  sourcemap: false,
  target: "es2022",
  platform: "neutral",
} as const;

// ESM: dist/index.js + index.d.ts (named exports and a default export).
// CJS: dist/core.cjs + core.d.cts; scripts/cjs-entry.mjs then writes dist/index.cjs,
// whose module.exports is the Flatlytics class itself, so every require form works.
export default defineConfig([
  { ...shared, entry: { index: "src/index.ts" }, format: ["esm"] },
  { ...shared, entry: { core: "src/index.ts" }, format: ["cjs"] },
]);
