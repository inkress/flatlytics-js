// Writes dist/index.cjs and dist/index.d.cts so CommonJS users can write either
//   const Flatlytics = require("@inkress/flatlytics")
//   const { Flatlytics } = require("@inkress/flatlytics")
// The module is the Flatlytics class; every named export hangs off it too.
import { readFileSync, writeFileSync } from "node:fs";

const dist = new URL("../dist/", import.meta.url);
const coreTypes = readFileSync(new URL("core.d.cts", dist), "utf8");

const match = coreTypes.match(/export \{([^}]*)\};?\s*$/);
if (!match) throw new Error("cjs-entry: no export list found at the end of dist/core.d.cts");

/** Exports of the core module (without `default`), noting which are type-only. */
const exportsList = match[1]
  .split(",")
  .map((part) => part.trim())
  .filter(Boolean)
  .map((part) => ({ typeOnly: part.startsWith("type "), name: part.replace(/^type\s+/, "").split(/\s+as\s+/).pop() }))
  .filter(({ name }) => name !== "default");
const names = exportsList.map(({ name }) => name);

// `export type X = core.X` drops type parameters, so refuse to build if a generic appears.
for (const { name, typeOnly } of exportsList) {
  if (typeOnly && new RegExp(`(type|interface) ${name}<`).test(coreTypes)) {
    throw new Error(`cjs-entry: ${name} is generic; add its type parameters to the namespace alias by hand`);
  }
}

// Static members of the class already carry these names; a namespace member would clash.
const STATICS = new Set(["snippet", "server"]);

const js = `"use strict";
const core = require("./core.cjs");
const Flatlytics = core.Flatlytics;
for (const key of Object.keys(core)) {
  if (key === "default" || key in Flatlytics) continue;
  Object.defineProperty(Flatlytics, key, { value: core[key], enumerable: true });
}
Object.defineProperty(Flatlytics, "default", { value: Flatlytics, enumerable: false });
module.exports = Flatlytics;
`;

const members = exportsList
  .filter(({ name }) => !STATICS.has(name))
  .map(({ name, typeOnly }) =>
    typeOnly ? `  export type ${name} = core.${name};` : `  export import ${name} = core.${name};`,
  )
  .join("\n");

const dts = `import core = require("./core.cjs");

declare class Flatlytics extends core.Flatlytics {}
declare namespace Flatlytics {
${members}
}
export = Flatlytics;
`;

writeFileSync(new URL("index.cjs", dist), js);
writeFileSync(new URL("index.d.cts", dist), dts);
console.log(`cjs-entry: wrote dist/index.cjs and dist/index.d.cts (${names.length} exports)`);
