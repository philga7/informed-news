# API smoke checklist

A quick check of `mvp/server` on its own: **sign in → topics → Add story → it shows in the Brief → remove it**. Nothing here calls an outside service except the one page you add. The product UI is the shell on :5173.

## Prerequisites

1. Copy env and set a local password:

   ```bash
   cp mvp/.env.example mvp/.env
   # Edit mvp/.env — set MVP_PASSWORD and SESSION_SECRET
   ```

2. Install and start:

   ```bash
   npm install
   npm run install:all
   npm run server   # or npm run dev (server + shell)
   ```

3. API health: [http://localhost:3001/health](http://localhost:3001/health).

## Checklist

| Step | Action | Pass when |
|------|--------|-----------|
| 1. Sign in | `POST /api/login` with `MVP_PASSWORD` | `{"ok":true}` + session cookie |
| 2. Topics | `GET /api/topics` | `ok: true` with the topic list |
| 3. Empty Brief | `GET /api/brief/overview` with the session cookie (without it: only `ok`, `version` and `signedIn: false`) | `ok: true`; every desired topic is in `sections` or `quiet` |
| 4. Add story | `POST /api/brief/seed` with `{ "title": "Smoke test seed", "topicId": "<desired topic id from step 2>", "urls": ["https://example.com/story"] }` | `ok: true` with `articleId`; step 3 again lists that id in the topic's section. A muted or duplicate story → `409` with the reason |
| 5. Remove | `POST /api/brief/stories/<articleId>/remove` | `{ "ok": true }`, and the id is gone from the overview |
| 6. Retired routes | `POST /api/fetch` with the session cookie | `404` ([NEWS-572](https://informedcrew.atlassian.net/browse/NEWS-572)) |

```bash
curl -s http://localhost:3001/health
curl -s -c /tmp/mvp-cookies -X POST http://localhost:3001/api/login \
  -H 'Content-Type: application/json' \
  -d "{\"password\":\"$MVP_PASSWORD\"}"
curl -s -b /tmp/mvp-cookies http://localhost:3001/api/topics | head -c 400
curl -s -b /tmp/mvp-cookies http://localhost:3001/api/brief/overview
```

Every route and its answers: [docs/MVP_API_COMPAT.md](../docs/MVP_API_COMPAT.md). How the Brief works: [docs/BRIEF.md](../docs/BRIEF.md).
