# Deploy shell reads the live version through a Cloudflare-proxied check hostname (NEWS-472)

**Decision:** Phil, Fri Dec 18, 2026 (about 12 PM ET).
- The Deploy shell guard and rollback check read the live version from the repo variable `LIVE_VERSION_URL`, a Cloudflare-proxied hostname (`news-api-version.informedcrew.com`) whose Caddy block serves only the live app's `/healthz`.
- Without the variable they read `PUBLIC_API_BASE/healthz` as before.
- With it, they also check that `PUBLIC_API_BASE` answers the same version, and refuse if it doesn't. They only warn if the runner can't reach `PUBLIC_API_BASE`.
- A timed-out or refused read names the RUNBOOK section "If the guard times out".

**Why:** some GitHub-hosted (Azure) runners can't reach the VPS on 443. Deploy shell failed twice on Dec 18 and once on Dec 17, and passed on a re-run each time.
- Everything on our side checked clean: UFW and iptables, fail2ban, the kernel logs and Caddy, by Grok Bot; Hostinger's firewall, by Phil.
- So the drop is upstream, in Hostinger's network, where we can't change it.
- Going through Cloudflare takes the runner-to-Hostinger path out of the deploy.

**What it rules out:**
- Proxying news-api itself through Cloudflare. It stays DNS-only, as decided on Dec 16, so HetrixTools sees Caddy's certificate and `/api/stream` is untouched.
- An allowlist of GitHub's runner addresses. They change constantly, and nothing on our side was blocking them anyway.
- Changing `PUBLIC_API_BASE` or the static build.
