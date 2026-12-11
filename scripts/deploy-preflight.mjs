#!/usr/bin/env node
/** Prints what a production deployment would upload. It does not deploy. */
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

execFileSync(process.execPath, ["scripts/check.mjs"], { stdio: "inherit" });

const manifest = JSON.parse(readFileSync("deploy.json", "utf8"));
const files = [];
function walk(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path);
    else files.push(path.replaceAll("\\", "/"));
  }
}
walk(manifest.assetsDirectory);

console.log("");
console.log("Production preflight (no deployment performed)");
console.log("  Site:    Cove — c80f09f0-524c-45be-8148-5f3f3704e9b4");
console.log("  Entry:   src/worker.js");
console.log(`  Assets:  ${manifest.assetsDirectory} (${files.length} files)`);
console.log("  Bindings: injected by Freebuff Sites (D1 DB, R2 FILES, auth vars).");
console.log("  Local D1/R2: .wrangler/state — excluded, never uploaded.");
console.log("  Secrets: not read, not printed, not replaced.");
console.log("");
console.log("Deployment still requires explicit owner approval. Nothing was published.");
