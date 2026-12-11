# Cove local development and production deployment

Cove has one frontend and one Worker source tree. There are no copied
`public-prod/` or `worker-prod/` files to keep in sync.

## Configuration map

| Purpose | File | Notes |
| --- | --- | --- |
| Local Worker + local D1/R2 | `wrangler.jsonc` | Local-only. D1 id is the placeholder, assets are `./public`. |
| Production upload manifest | `deploy.json` | Entry `src/worker.js`, assets `./public`. |
| Production platform | Freebuff Sites, project **Cove** | Site id `c80f09f0-524c-45be-8148-5f3f3704e9b4`. Injects production D1 (`DB`), R2 (`FILES`) and auth variables. |
| Local state | `.wrangler/state/` | Git-ignored. Never uploaded, never copied to production. |
| Android build | `android/build.sh` | Separate artifact. A website deployment is **not** an APK update. |

`wrangler.jsonc` must not receive the production D1 id or production secrets.
`deploy.json` must not contain local state or secrets.

## Daily local development

```bash
npm install
npm run dev
```

Open <http://127.0.0.1:8788>. The dev server binds only to loopback, so it is
never exposed on the network and there is no redirect to the production site.
Wrangler reloads the Worker on save; HTML/CSS/JS in `public/` are served from
disk on the next request. Local D1/R2 data lives in `.wrangler/state/` and is
independent of production.

Useful checks:

```bash
npm run check           # syntax, local config, deploy manifest
npm run deploy:preflight # dry run; lists what production would upload
```

## What changes need a migration?

The Worker runs its idempotent schema setup (`CREATE TABLE IF NOT EXISTS`,
`addColumn`, indexes) at startup. A change is a migration when it adds or
changes a column, table, index, backfill or stored data.

- Additive column/table/index: explain the change, verify locally against
  `.wrangler/state`, then deploy. Production applies it on the first request.
- Backfill or rewrite of existing rows: must be reviewed separately. It is not
  run against production without explicit approval, and local rows are never
  copied into production.
- Destructive changes (drop/rename) are not part of this workflow.

Check the local endpoint after a schema change, and check existing accounts,
messages, spaces, friendships, uploads and role/privacy behavior before
considering production.

## Controlled production deployment

`npm run deploy` is deliberately blocked. Production publishing is a separate,
explicit step because Sites injects the real bindings and holds the production
data.

1. Run `npm run check` and `npm run deploy:preflight`.
2. Test the change at `http://127.0.0.1:8788` (desktop and, when available, Android).
3. Ask for production approval, naming the site, environment, commit/files and
   migration impact.
4. Only after explicit approval, deploy the `deploy.json` manifest with the Sites
   flow.
5. Verify the public URL serves the new code. A successful upload alone is not
   proof: the environment must be published and the page must load without
   console/network errors.
6. Verify accounts can sign in and existing data is present. Never replace
   production D1/R2 with local state or local secrets.

Preview and production are independent. The public Cove URL currently used is
the **preview** environment (`https://cove-zdij2v-preview.freebuff.site`); it is
not updated by local edits.

## Android

`android/build.sh` produces the APK from the same repository, but the APK talks
to the deployed Worker. Publishing a website change does not update installed
APKs, and building an APK does not publish the website. Rebuild and distribute
the APK separately after its own checks.
