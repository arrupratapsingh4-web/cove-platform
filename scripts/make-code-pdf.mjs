// Generates a PDF of the app's source code by building a print-ready HTML
// document and rendering it with headless Chrome.
import { readFileSync, writeFileSync, mkdirSync, existsSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, resolve, extname } from "node:path";
import os from "node:os";

const ROOT = resolve(process.cwd());
const OUT_PDF = join(ROOT, "Cove-source-code.pdf");
const TMP_DIR = join(os.tmpdir(), "cove-code-pdf");

// Files included in the PDF, in reading order.
const FILES = [
  "package.json",
  "wrangler.jsonc",
  "deploy.json",
  ".gitignore",
  "src/worker.js",
  "public/index.html",
  "public/styles.css",
  "public/app.js",
  "public/sw.js",
  "public/manifest.webmanifest",
  "scripts/make-icons.mjs",
  "scripts/make-code-pdf.mjs",
  // Native Android app
  "android/AndroidManifest.xml",
  "android/build.sh",
  "android/add_dex.py",
  "android/res/values/strings.xml",
  "android/src/app/cove/chat/Session.java",
  "android/src/app/cove/chat/Api.java",
  "android/src/app/cove/chat/Ui.java",
  "android/src/app/cove/chat/MainActivity.java",
  "android/src/app/cove/chat/AuthScreen.java",
  "android/src/app/cove/chat/ChatsScreen.java",
  "android/src/app/cove/chat/DmScreen.java",
  "android/src/app/cove/chat/FriendsScreen.java",
  "android/src/app/cove/chat/SpacesScreen.java",
  "android/src/app/cove/chat/SpaceScreen.java",
  "android/src/app/cove/chat/MeScreen.java",
];

const ASSETS = [
  "public/icon.svg",
  "public/icon-192.png",
  "public/icon-512.png",
  "public/icon-maskable-512.png",
  "public/apple-touch-icon.png",
  "android/res/mipmap-xxxhdpi/ic_launcher.png",
  "Cove.apk",
];

const esc = (s) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const entries = FILES.map((rel) => {
  const text = readFileSync(join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");
  const lines = text.replace(/\n$/, "").split("\n");
  return { rel, lines, bytes: Buffer.byteLength(text, "utf8") };
});

const totalLines = entries.reduce((n, e) => n + e.lines.length, 0);
const totalBytes = entries.reduce((n, e) => n + e.bytes, 0);
const today = new Date().toISOString().slice(0, 10);

const codeBlocks = entries
  .map((e) => {
    const body = e.lines
      .map((line, i) => {
        const num = String(i + 1).padStart(4, " ");
        return `<span class="ln">${num}</span>  ${esc(line) || " "}`;
      })
      .join("\n");
    return `<section class="file">
      <div class="file__head">
        <span class="file__name">${esc(e.rel)}</span>
        <span class="file__meta">${e.lines.length} lines &middot; ${e.bytes} bytes</span>
      </div>
      <pre class="code">${body}</pre>
    </section>`;
  })
  .join("\n");

const tocRows = entries
  .map(
    (e) =>
      `<tr><td class="toc__path">${esc(e.rel)}</td><td class="toc__num">${e.lines.length}</td><td class="toc__num">${e.bytes}</td></tr>`,
  )
  .join("\n");

const assetRows = ASSETS.map(
  (rel) => `<tr><td class="toc__path">${esc(rel)}</td><td class="toc__num">binary</td></tr>`,
).join("\n");

const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<title>Cove — Source Code</title>
<style>
  @page { size: A4; margin: 14mm 12mm 14mm 12mm; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    font-family: "Segoe UI", system-ui, sans-serif;
    color: #14181f;
    font-size: 10pt;
  }
  .cover {
    height: 262mm;
    display: flex;
    flex-direction: column;
    justify-content: center;
    break-after: page;
  }
  .cover__kicker { font-size: 9pt; letter-spacing: .18em; text-transform: uppercase; color: #6b7686; }
  .cover h1 { font-size: 40pt; margin: 6mm 0 2mm; letter-spacing: -.02em; }
  .cover__sub { font-size: 13pt; color: #47536a; margin: 0 0 14mm; }
  .cover__rule { height: 2px; background: #14181f; width: 40mm; margin-bottom: 10mm; }
  .cover__stats { display: flex; gap: 14mm; }
  .cover__stat b { display: block; font-size: 18pt; font-weight: 650; }
  .cover__stat span { font-size: 8.5pt; color: #6b7686; text-transform: uppercase; letter-spacing: .1em; }
  h2 { font-size: 15pt; margin: 0 0 1mm; }
  .section-note { font-size: 9pt; color: #6b7686; margin: 0 0 6mm; }
  table { width: 100%; border-collapse: collapse; font-size: 9.5pt; }
  th, td { text-align: left; padding: 2.2mm 2mm; border-bottom: .4pt solid #dfe4ea; }
  th { font-size: 8pt; text-transform: uppercase; letter-spacing: .1em; color: #6b7686; border-bottom: .8pt solid #14181f; }
  .toc__path { font-family: "Cascadia Mono", Consolas, monospace; font-size: 9pt; }
  .toc__num { text-align: right; width: 22mm; color: #47536a; }
  .toc { break-after: page; }
  .file { break-before: page; }
  .file__head {
    display: flex; justify-content: space-between; align-items: baseline;
    border-bottom: .8pt solid #14181f; padding-bottom: 1.5mm; margin-bottom: 2.5mm;
  }
  .file__name { font-family: "Cascadia Mono", Consolas, monospace; font-size: 11pt; font-weight: 700; }
  .file__meta { font-size: 8pt; color: #6b7686; }
  pre.code {
    margin: 0;
    font-family: "Cascadia Mono", Consolas, monospace;
    font-size: 7.1pt;
    line-height: 1.42;
    white-space: pre-wrap;
    word-break: break-word;
    tab-size: 2;
    color: #1b2330;
  }
  .ln { color: #a9b3c1; }
</style></head>
<body>
  <div class="cover">
    <div class="cover__kicker">Source code</div>
    <h1>Cove</h1>
    <p class="cover__sub">Messaging app &mdash; Cloudflare Workers, D1, R2 and Supabase auth</p>
    <div class="cover__rule"></div>
    <div class="cover__stats">
      <div class="cover__stat"><b>${entries.length}</b><span>Files</span></div>
      <div class="cover__stat"><b>${totalLines.toLocaleString("en-US")}</b><span>Lines</span></div>
      <div class="cover__stat"><b>${Math.round(totalBytes / 1024)} KB</b><span>Text</span></div>
      <div class="cover__stat"><b>${today}</b><span>Snapshot</span></div>
    </div>
  </div>

  <div class="toc">
    <h2>Contents</h2>
    <p class="section-note">Text sources, complete and unedited. Binary assets are listed below.</p>
    <table>
      <thead><tr><th>File</th><th class="toc__num">Lines</th><th class="toc__num">Bytes</th></tr></thead>
      <tbody>${tocRows}</tbody>
    </table>
    <p class="section-note" style="margin-top:8mm">Binary assets (not printable)</p>
    <table>
      <thead><tr><th>File</th><th class="toc__num">Type</th></tr></thead>
      <tbody>${assetRows}</tbody>
    </table>
  </div>

  ${codeBlocks}
</body></html>`;

mkdirSync(TMP_DIR, { recursive: true });
const htmlPath = join(TMP_DIR, "cove-source.html");
writeFileSync(htmlPath, html, "utf8");

const CHROMES = [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
];
const chrome = CHROMES.find((p) => existsSync(p));
if (!chrome) throw new Error("No Chrome or Edge found for PDF rendering");

const profileDir = join(TMP_DIR, "profile");
const toUrl = (p) => "file:///" + p.replace(/\\/g, "/").replace(/ /g, "%20");

execFileSync(
  chrome,
  [
    "--headless=new",
    "--disable-gpu",
    "--disable-extensions",
    "--no-first-run",
    "--no-pdf-header-footer",
    "--print-to-pdf-no-header",
    `--user-data-dir=${profileDir}`,
    "--virtual-time-budget=15000",
    `--print-to-pdf=${OUT_PDF}`,
    toUrl(htmlPath),
  ],
  { stdio: "pipe", timeout: 120000 },
);

rmSync(profileDir, { recursive: true, force: true });
console.log("PDF written:", OUT_PDF);
