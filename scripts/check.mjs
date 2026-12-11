#!/usr/bin/env node
/**
 * Local-only consistency check. It never contacts Cloudflare and never reads
 * secrets. Run with `npm run check`.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const root = process.cwd();
const failures = [];

function fail(message) {
  failures.push(message);
}

function jsonc(path) {
  const raw = readFileSync(path, "utf8")
    .replace(/^\s*\/\/.*$/gm, "")
    .replace(/\/\*[\s\S]*?\*\//g, "");
  try {
    return JSON.parse(raw);
  } catch (error) {
    fail(`${path} is not valid JSONC: ${error.message}`);
    return null;
  }
}

function syntax(path) {
  try {
    execFileSync(process.execPath, ["--check", path], { stdio: "pipe" });
  } catch (error) {
    fail(`${path} has a syntax error:\n${error.stderr?.toString() || error.message}`);
  }
}

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...walk(path));
    else out.push(path);
  }
  return out;
}

for (const path of ["src/worker.js", "public/app.js", "public/sw.js"]) {
  syntax(path);
}

const pkg = JSON.parse(readFileSync("package.json", "utf8"));
if (/wrangler\s+deploy/.test(pkg.scripts?.deploy ?? "")) {
  fail("package.json deploy still runs `wrangler deploy`; production must go through Sites after approval.");
}
if (!String(pkg.scripts?.dev ?? "").includes("127.0.0.1")) {
  fail("package.json dev must bind to 127.0.0.1 so localhost is never public.");
}

const wrangler = jsonc("wrangler.jsonc");
if (wrangler) {
  if (!/local/i.test(readFileSync("wrangler.jsonc", "utf8").slice(0, 400))) {
    fail("wrangler.jsonc should say it is the local-only configuration.");
  }
  if (wrangler.main !== "src/worker.js") fail("wrangler.jsonc main must be src/worker.js.");
  if (wrangler.assets?.directory !== "./public") fail("wrangler.jsonc assets must be ./public.");
  const db = wrangler.d1_databases?.[0];
  if (db?.database_id !== "00000000-0000-0000-0000-000000000000") {
    fail("wrangler.jsonc must not contain a production D1 id; Sites injects production bindings.");
  }
}

const manifest = JSON.parse(readFileSync("deploy.json", "utf8"));
const module = manifest.modules?.find((item) => item.name === manifest.entrypoint);
if (!module || module.path !== "./src/worker.js") fail("deploy.json entrypoint must point at ./src/worker.js.");
if (manifest.assetsDirectory !== "./public") fail("deploy.json assetsDirectory must be ./public.");

for (const path of [module?.path, manifest.assetsDirectory].filter(Boolean)) {
  if (!existsSync(path)) fail(`deploy.json references missing path ${path}.`);
}

if (existsSync(manifest.assetsDirectory ?? "")) {
  const assets = walk(manifest.assetsDirectory);
  for (const asset of assets) {
    const rel = relative(root, asset).replaceAll("\\", "/");
    if (rel.includes("/.wrangler/") || rel.startsWith(".wrangler/")) fail(`Local state would be uploaded: ${rel}`);
    if (/\.(map|pem|key|env|sqlite|sqlite3|db)$/i.test(rel)) fail(`Private file would be uploaded: ${rel}`);
    if (rel.includes("/node_modules/")) fail(`Dependency would be uploaded: ${rel}`);
  }
  const index = readFileSync(join(manifest.assetsDirectory, "index.html"), "utf8");
  if (!index.includes('src="/app.js"')) fail("public/index.html no longer loads /app.js.");
}

if (failures.length) {
  console.error(`Cove check failed (${failures.length}):`);
  for (const item of failures) console.error(`- ${item}`);
  process.exit(1);
}
console.log("Cove check passed: Worker/public syntax, local Wrangler config, and deploy manifest are consistent.");
