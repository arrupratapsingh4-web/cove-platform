import { readFileSync } from "node:fs";

const html = readFileSync("public/index.html", "utf8");
const js = readFileSync("public/app.js", "utf8");

const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));

const mapBody = js.slice(js.indexOf("const els = {"), js.indexOf("};", js.indexOf("const els = {")));
const defined = new Set([...mapBody.matchAll(/^\s*([A-Za-z0-9_]+):/gm)].map((m) => m[1]));

const used = new Set([...js.matchAll(/\bels\.([A-Za-z0-9_]+)/g)].map((m) => m[1]));

const missingFromMap = [...used].filter((n) => !defined.has(n));
const deadEntries = [...defined].filter((n) => {
  const m = mapBody.match(new RegExp(`\\b${n}:\\s*\\$\\("([^"]+)"\\)`));
  return m && !ids.has(m[1]);
});

console.log("els entries:", defined.size, "| els.* used:", used.size);
console.log("used but NOT defined in els map:", missingFromMap.length ? missingFromMap : "none");
console.log("defined but id missing from index.html:", deadEntries.length ? deadEntries : "none");
// Only missing entries crash the app (undefined.value). Stale entries are noisy but harmless.
process.exit(missingFromMap.length ? 1 : 0);
