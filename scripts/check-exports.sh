#!/bin/sh
# Packs the package and proves every import/require form works from the tarball,
# at runtime (Node) and for TypeScript (CommonJS and ESM consumers).
set -eu
ROOT=$(cd "$(dirname "$0")/.." && pwd)
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
cd "$ROOT"
TGZ=$(npm pack --silent --pack-destination "$WORK" | tail -1)
mkdir -p "$WORK/app/node_modules/@inkress/flatlytics"
tar -xzf "$WORK/$TGZ" -C "$WORK/app/node_modules/@inkress/flatlytics" --strip-components=1
ln -s "$ROOT/node_modules/typescript" "$WORK/app/node_modules/typescript"
ln -s "$ROOT/node_modules/@types" "$WORK/app/node_modules/@types"
cd "$WORK/app"

cat > require.cjs <<'JS'
const assert = require("node:assert");
const A = require("@inkress/flatlytics");
const { Flatlytics: B, FlatlyticsError } = require("@inkress/flatlytics");
const C = require("@inkress/flatlytics").default;
for (const F of [A, B, C]) assert.ok(new F({ apiKey: "flk_test" }) instanceof A);
assert.strictEqual(typeof FlatlyticsError, "function");
assert.strictEqual(typeof A.snippet, "function");
assert.strictEqual(typeof A.server, "function");
console.log("require: 3 forms ok");
JS
cat > import.mjs <<'JS'
import assert from "node:assert";
import A from "@inkress/flatlytics";
import { Flatlytics as B, FlatlyticsError } from "@inkress/flatlytics";
import * as ns from "@inkress/flatlytics";
for (const F of [A, B, ns.default, ns.Flatlytics]) assert.ok(new F({ apiKey: "flk_test" }) instanceof B);
assert.strictEqual(typeof FlatlyticsError, "function");
console.log("import: 4 forms ok");
JS
node require.cjs
node import.mjs

# TypeScript consumers: node16 ESM (.mts), node16 CJS (.cts), classic commonjs + esModuleInterop.
cat > esm.mts <<'TS'
import A from "@inkress/flatlytics";
import { Flatlytics, type FlatlyticsOptions, type QuerySpec } from "@inkress/flatlytics";
const o: FlatlyticsOptions = { apiKey: "flk_x" };
const a: Flatlytics = new A(o);
const spec: QuerySpec | null = null;
void a; void spec;
TS
cat > cjs.cts <<'TS'
import A = require("@inkress/flatlytics");
import { Flatlytics, type FlatlyticsOptions, type QuerySpec } from "@inkress/flatlytics";
const o: FlatlyticsOptions = { apiKey: "flk_x" };
const a = new A(o);
const b: Flatlytics = a;
const e = new A.FlatlyticsError(401, "unauthorized", "x");
const s: QuerySpec | null = null;
void b; void e; void s; void A.snippet; void A.server;
TS
cat > interop.ts <<'TS'
import A from "@inkress/flatlytics";
import { Flatlytics } from "@inkress/flatlytics";
const a: Flatlytics = new A({ apiKey: "flk_x" });
void a;
TS
TSC="node node_modules/typescript/bin/tsc --noEmit --target es2022 --strict --skipLibCheck false --types node"
$TSC --module node16 --moduleResolution node16 esm.mts cjs.cts
$TSC --module commonjs --moduleResolution node10 --esModuleInterop interop.ts
$TSC --module esnext --moduleResolution bundler interop.ts
echo "typescript: node16 esm + cjs, commonjs interop, bundler ok"
