# NEWS-423: the shell on Cloudflare (Workers Static Assets)

Approach: SDD, inline in a Claude session, one fresh sub-agent review before the PR.
Grill answered by Phil on 2026-12-15 (18:48 ET): "Go with all recs".

## Decisions (grill)
1. `adapter-static` with the Worker's SPA fallback (assets-only Worker, no script). `SHELL_TARGET=static` picks it; the VPS keeps `adapter-node` (default). Static output: `apps/web/build-static`.
2. Wrangler (`apps/web/wrangler.jsonc`), because `cf` 1.1.0 refuses SvelteKit ("cf does not support SvelteKit projects yet"). `PUBLIC_API_BASE` at build time, empty = same-origin `/api`. One helper `apiUrl()`.
3. DNS: informedcrew.com nameservers move to Cloudflare (free full setup); `news-api` stays DNS-only.
4. Playwright: static build on one localhost port, API on another, `CORS_ORIGINS` set; a Node static server with SPA fallback.
5. Manual deploys (`wrangler deploy` from Phil's machine); `workers_dev` and preview URLs off.
6. Cutover with the VPS shell untouched; rollback = detach the custom domain / clear `CORS_ORIGINS`. Retiring the VPS shell is a follow-up.

## Tasks
- [x] T1 `apiUrl()` + `PUBLIC_API_BASE` (validated at build), every `/api` literal through it, guard test (no bare `/api` literal, every fetch credentialed).
- [x] T2 adapter switch, `build:static`, `wrangler.jsonc`, `deploy:cloudflare`, repo contract test.
- [x] T3 e2e cross-origin stack + spec (sign-in, Home, story page, live push, deep-link reload).
- [x] T4 docs: RUNBOOK "Shell on Cloudflare", decision file, whats-new fragment, PRODUCT_SPEC, ROADMAP table rename.
- [ ] T5 full checks, fresh review, PR.

## Ledger
- T1 done: `apiUrl()` + `apiBase.js`; 60 `/api` literals in 25 files wrapped; every fetch was already credentialed; guard tests in `src/lib/api/apiUrl.test.ts`.
- T2 done: adapter switch, `build:static`/`build:cloudflare`/`deploy:cloudflare`, `wrangler.jsonc`, `tests/shell-cloudflare.test.js`. `wrangler deploy --dry-run` OK; `wrangler dev` serves deep links as index.html 200.
- T3 done: `e2e/stack/start-cross-origin.mjs`, `staticShell.mjs`, `playwright.cross-origin.config.ts`, `e2e/cross-origin/shell-cloudflare.spec.ts` (2 passing, real Postgres).
- T4 done: RUNBOOK "Shell on Cloudflare", decision file, whats-new fragment, PRODUCT_SPEC "Public address", ROADMAP table renamed, README Hosting.
- Ruling: Wrangler runs pinned via `bunx wrangler@4.173.1`, not a devDependency — keeps workerd out of the VPS image and CI installs — costs a network fetch at deploy.
- Ruling: `@sveltejs/adapter-static@^3.0.11` — 4.x peers on SvelteKit 3 — none.
- Ruling: the e2e static build goes to `build-e2e-static` (`SHELL_STATIC_OUT`) — a localhost-API build must never sit in `build-static` for a bare `wrangler deploy` — one more ignored folder.
- Ruling: the cross-origin e2e uses a real scratch Postgres (refuses a non-local host) — email sign-in, stories and live push need it; nothing mocked — needs `E2E_POSTGRES_PASSWORD` to run.
- Ruling: README "Hosting (Vercel)" rewritten — it said the UI moves to Vercel — none. `vercel.json` left as is (its test still guards auto-deploys off); removing it is a follow-up.
