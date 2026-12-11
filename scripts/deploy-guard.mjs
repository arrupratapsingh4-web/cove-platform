#!/usr/bin/env node
/**
 * `npm run deploy` intentionally does not publish. Sites owns production
 * bindings, D1 and R2; a raw `wrangler deploy` would use the placeholder local
 * database id and must never run against production.
 */
const SITE_ID = "c80f09f0-524c-45be-8148-5f3f3704e9b4";
const approval = process.env.COVE_PRODUCTION_APPROVED ?? "";

if (approval !== SITE_ID) {
  console.error("Production deployment blocked.");
  console.error("");
  console.error("This command never publishes by itself. Ask in the Cove chat for a production");
  console.error("deployment and confirm the exact artifact after reviewing `npm run deploy:preflight`.");
  console.error("");
  console.error("Why: `wrangler.jsonc` is the LOCAL config (placeholder D1 id). Production data,");
  console.error("D1 and R2 bindings are supplied by Freebuff Sites.");
  process.exit(1);
}

console.log("Approval marker present, but this CLI still does not publish.");
console.log("Use the Sites deployment flow in the chat so production bindings are injected.");
console.log("Run `npm run deploy:preflight` first and verify the deployed URL afterwards.");
process.exit(1);
