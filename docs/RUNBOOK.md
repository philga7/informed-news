# Runbook: Informed News on the Hostinger VPS

Plain-language steps for running Informed News in Docker on the VPS and reaching it over Tailscale. The checks in "Public-access checks" are Phil's to run; this document does not claim they have passed.

## Repo

- Path: `/opt/informed-news`, owner `deploy`. The checkout stays detached on purpose, pinned to a release tag (`vX.Y.Z`, cut by semantic-release), not to `main` or a bare SHA.
- One-time clone if the directory is missing:

```bash
git clone https://github.com/philga7/informed-news.git /opt/informed-news
```

## Env file

- Path: `/opt/informed-news/.env`, owner `root:root`, mode `600`.
- The file is already on the server. Do not recreate it from scratch or chown it to `deploy`.
- First-time laptop/VPS setup: create it by copying `mvp/.env.example` to `/opt/informed-news/.env`, set owner `root:root` and mode `600`, then edit the placeholders. Do not paste a real password into any doc. Do not print the file.
- Compose interpolates `$` in env values. A bcrypt `MVP_PASSWORD_HASH` must be single-quoted, or each `$` written as `$$`, or login breaks.
- The key list lives in `mvp/.env.example`. Required: a password (`MVP_PASSWORD` or `MVP_PASSWORD_HASH`) and `SESSION_SECRET`. Everything else is optional.
- On the VPS set `SEARXNG_URL=http://searxng:8080`.
- Nanobot's env file and Compose project stay separate from this one. Informed News uses the Compose project `informed-news` and only joins the external network `nanobot-mem0`.
- A QA instance uses a different env file. See [QA instance](#qa-instance).

## Start, logs, stop

From `/opt/informed-news`. Live `docker compose` commands run as root, because the live `.env` and `postgres.env` are not readable by `deploy`.

```bash
docker compose up -d --no-build --pull never
docker compose logs
docker compose down
```

The image is `informed-news:local`, set by [Live promotion](#live-promotion). This command does not build and does not pull. CI uses `informed-news:ci`. The port is published on `127.0.0.1` only. The Compose service is named `app`.

Live commands must not pass `-p` and must not set `COMPOSE_PROJECT_NAME`. Either one names a different volume, so the app looks empty even though `informed-news-data` is still there. Before a live `up`, `docker compose config` should show volume `informed-news-data`.

## Update

The checkout moves by release tag, detached. Find the tag on the GitHub releases page (or `git tag --list 'v*' --sort=-v:refname` after a fetch). Then, from `/opt/informed-news`:

```bash
scripts/vps-update-checkout.sh vX.Y.Z
```

The script runs `git fetch --tags origin`, then checks the tag exists, there are no changes to tracked files (untracked files such as `qa.env`, `.env.bak`, and `postgres.env.bak` are left alone), and the move is a fast-forward from the current HEAD. It also checks that your user can write to and enter the folder of every file the move changes (for a new folder, the nearest one that exists). It refuses otherwise and changes nothing. It checks the tag out detached, then verifies that HEAD is on the tag and no tracked file differs from it, and prints the old and new SHA and tag. Running it again with the same tag succeeds and leaves HEAD on that tag.

If it says it cannot update some paths, fix the ownership of the folders that hold the listed paths (they are often owned by root), then run it again. If it says the checkout failed, stop the deploy: HEAD may have moved, and the script does not roll back. Fix the cause (usually ownership), restore the listed tracked files with `git restore --staged --worktree -- <paths>`, because the script refuses a dirty tree, then run it again.

If HEAD is on a commit of `main` that is past the latest release tag (for example a `docs:` or `chore:` merge, which semantic-release does not tag), the first move to that tag is not a fast-forward and the script refuses it. Wait for the next release, or do a one-time manual move that Phil approves.

The script only moves the checkout. Switching the running server is a separate step. Do not run either from CI or from a pull request. Confirm CI on `main` is green for the change in a release before deploying it. QA starts on Claude's ping that the release is ready, without waiting for Phil ([decision](decisions/2026-12-29-qa-on-the-ping-live-and-shell-on-green.md)). Build and test that tag on QA with the command in [Project, volume, and port](#project-volume-and-port). That command is the first QA start and the build for each release. It builds `informed-news:qa` and does not retag the live image. Then follow [Promote, don't rebuild](#promote-dont-rebuild) and [Live promotion](#live-promotion). Do not build a live image.

## Promote, don't rebuild

Test one image. Promote that image by retagging it. Do not build a second image for production.

1. Back up configuration first. Do not delete configuration or data. Each environment keeps its own configuration and its own data. Only the image is shared.
2. Tag the image production is running now as `live-prev-<version>`, so rollback has that image.
3. Tag the tested image as `live-<version>` and as the tag the production service is set to run.
4. Record the tested image id and the production image id. If they are not the same id, stop. Do not start the new container.
5. Start production from that tag. Do not build and do not pull.
6. Record the id of the image the running production container is using. If it is not the tested image id, stop and roll back.
7. Rollback tags `live-prev-<version>` back onto the tag the service runs, then starts again. Do not build and do not pull.

## Live promotion

Run this once every QA check has passed; it does not wait for Phil ([decision](decisions/2026-12-29-qa-on-the-ping-live-and-shell-on-green.md)). If any check failed, stop and report it to Phil. If the release's QA prompt says to stop before live, stop there. Do not run it from CI or from a pull request. From `/opt/informed-news`, in the same root shell as the other live commands. Do not export `COMPOSE_PROJECT_NAME`, `INFORMED_NEWS_IMAGE`, `INFORMED_NEWS_ENV_FILE`, `INFORMED_NEWS_DATA_VOLUME`, or `INFORMED_NEWS_PORT`. An exported QA value would point this step at the QA project, image, env file, or volume. Replace every `vX.Y.Z` with the release, without the leading `v` in the image tag (`v0.74.0` uses `0.74.0`).

QA has already passed on one image. `QA_READY_ID` is that image id from the QA READY note. It is an image id, not a secret. The live service runs `informed-news:local`. This step points that tag, and `informed-news:live-vX.Y.Z`, at the tested image. It does not build and it does not pull. QA still builds `informed-news:qa` on its own project. A QA build still must not retag `informed-news:local`.

Env and data stay per environment. Live keeps `/opt/informed-news/.env` and volume `informed-news-data`. QA keeps `/opt/informed-news/qa.env` and volume `informed-news-qa-data`. Do not edit either env file here. Never delete `/opt/informed-news/.env`. Never remove `informed-news-data`. Do not run `docker compose down -v`. Do not run `docker volume rm`.

Back up first. Each release keeps its own copy. If that copy is already there, leave it. `cp -a` keeps owner and mode. Do not print the files. Do not delete the backups.

```bash
if [ ! -e /opt/informed-news/.env.bak-vX.Y.Z ]; then
  cp -a /opt/informed-news/.env /opt/informed-news/.env.bak-vX.Y.Z
fi
if [ ! -e /opt/informed-news/postgres.env.bak-vX.Y.Z ]; then
  cp -a /opt/informed-news/postgres.env /opt/informed-news/postgres.env.bak-vX.Y.Z
fi
```

Read the QA READY id before tagging anything new. Tag `informed-news:qa-vX.Y.Z` only after the running QA container's image is that id. A failed check does not leave that tag. If live is already running that image, stop. If `informed-news:live-prev-vX.Y.Z` already exists, stop. Do not delete that tag and do not run this block again. A second run would point Rollback at whatever live is running now. If the container was recreated, run [Rollback](#rollback) instead. Otherwise tag the image the live container is running as `informed-news:live-prev-vX.Y.Z`, then tag that same QA id as `informed-news:live-vX.Y.Z` and `informed-news:local`. If those live tags are not that id, put `informed-news:local` back on `informed-news:live-prev-vX.Y.Z` and stop. Do not start the container. The running live container is still on the previous image.

Paste the block below with its parentheses. It runs in a subshell, so a stop returns to this root shell. It does not close the shell, and it does not leave `set -e` on. If the live `up` fails, the block puts `informed-news:local` back on `informed-news:live-prev-vX.Y.Z` and tells you to run [Rollback](#rollback). The container may already have been recreated. Rollback starts it on the previous image.

```bash
(
set -euo pipefail
: "${QA_READY_ID:?set QA_READY_ID to the image id from the QA READY note}"
prev_id=$(docker inspect --format '{{.Image}}' "$(docker compose ps -q app)")
qa_id=$(docker image inspect --format '{{.Id}}' "$QA_READY_ID")
qa_running=$(docker inspect --format '{{.Image}}' "$(docker compose --env-file /opt/informed-news/qa.env -p informed-news-qa ps -q app)")
if [ "$qa_running" != "$qa_id" ]; then
  echo "stop: running QA image id does not match the QA READY note" >&2
  exit 1
fi
if [ "$prev_id" = "$qa_id" ]; then
  echo "stop: live is already running the tested QA image" >&2
  exit 1
fi
if docker image inspect informed-news:live-prev-vX.Y.Z >/dev/null 2>&1; then
  echo "stop: informed-news:live-prev-vX.Y.Z already exists" >&2
  exit 1
fi
docker tag "$prev_id" informed-news:live-prev-vX.Y.Z
docker tag "$qa_id" informed-news:qa-vX.Y.Z
docker tag "$qa_id" informed-news:live-vX.Y.Z
docker tag "$qa_id" informed-news:local
live_id=$(docker image inspect --format '{{.Id}}' informed-news:live-vX.Y.Z)
local_id=$(docker image inspect --format '{{.Id}}' informed-news:local)
if [ "$qa_id" != "$live_id" ] || [ "$qa_id" != "$local_id" ]; then
  docker tag informed-news:live-prev-vX.Y.Z informed-news:local
  echo "stop: live image id does not match the tested QA image id" >&2
  exit 1
fi
if ! docker compose up -d --no-build --pull never; then
  docker tag informed-news:live-prev-vX.Y.Z informed-news:local
  echo "stop: live up failed. informed-news:local is back on live-prev. Run Rollback." >&2
  exit 1
fi
running_id=$(docker inspect --format '{{.Image}}' "$(docker compose ps -q app)")
printf 'qa=%s\nlive=%s\n' "$qa_id" "$running_id"
if [ "$running_id" != "$qa_id" ]; then
  docker tag informed-news:live-prev-vX.Y.Z informed-news:local
  if ! docker compose up -d --no-build --pull never; then
    echo "stop: running live image id does not match the tested QA image id. Rollback up failed." >&2
    exit 1
  fi
  echo "stop: running live image id does not match the tested QA image id" >&2
  exit 1
fi
)
```

Record both ids from that print. They are the same id. Live commands must not pass `-p` and must not set `COMPOSE_PROJECT_NAME`. Before the `up`, `docker compose config` should show volume `informed-news-data` and image `informed-news:local`.

The `up` recreates the app container on the retagged image. It does not create or delete `informed-news-data`. It does not change `/opt/informed-news/.env`.

### Rollback

Rollback uses the `informed-news:live-prev-vX.Y.Z` tag from the promotion above. It does not build and it does not pull. It does not delete `/opt/informed-news/.env` or remove `informed-news-data`.

**Back past schema v23 ([NEWS-552](https://informedcrew.atlassian.net/browse/NEWS-552)):** an older server does not know that an item is for the admin only and shows it to every reader. Before the block below, comment out the `feeders/world` cron line and delete those items from the live database: `DELETE FROM breaking_items WHERE admin_only;`.

Paste the parentheses with the block. A stop returns to the root shell.

```bash
(
set -euo pipefail
docker tag informed-news:live-prev-vX.Y.Z informed-news:local
prev_id=$(docker image inspect --format '{{.Id}}' informed-news:live-prev-vX.Y.Z)
local_id=$(docker image inspect --format '{{.Id}}' informed-news:local)
if [ "$prev_id" != "$local_id" ]; then
  echo "stop: rollback image id does not match live-prev" >&2
  exit 1
fi
if ! docker compose up -d --no-build --pull never; then
  echo "stop: rollback up failed. informed-news:local is on live-prev." >&2
  exit 1
fi
running_id=$(docker inspect --format '{{.Image}}' "$(docker compose ps -q app)")
if [ "$running_id" != "$prev_id" ]; then
  echo "stop: running live image id does not match live-prev" >&2
  exit 1
fi
printf 'live=%s\n' "$running_id"
)
```

## Health check

```bash
curl -fsS http://127.0.0.1:3001/healthz
```

### Planned-maintenance notice (NEWS-450)

Before planned downtime, `/healthz` can carry a notice for the shell to show. Set both in `/opt/informed-news/.env`:

```
MAINTENANCE_NOTICE=Planned maintenance. Back by 2 AM ET.
MAINTENANCE_UNTIL=2026-12-20T07:00:00Z
```

Then recreate the container (the values are read once at startup, so editing `.env` alone changes nothing). `/healthz` then answers `{"status":"ok","version":"X.Y.Z","notice":"…","until":"2026-12-20T07:00:00.000Z"}`. The version guard in Deploy shell reads only `version`, and the check hostname ([If the guard times out](#if-the-guard-times-out)) proxies the same app, so both keep working.

- **Both are required.** One without the other, an `until` that is not an ISO 8601 time with a zone (`Z` or `+hh:mm`), or a notice over 280 characters is ignored, and one `Maintenance notice ignored: …` warning is logged at startup (`docker logs`). The body then has no `notice`.
- **It ends itself.** Once `until` has passed, `notice` and `until` leave the body without a restart. Remove the two lines and recreate the container at the next deploy to tidy up.
- **Readers see it** as a blue PLANNED banner above every shell page (NEWS-462), within 5 minutes on an open tab. Write the whole message in `MAINTENANCE_NOTICE`, start time included: the banner adds nothing to it. `MAINTENANCE_UNTIL` is the end of the work. If the API can't be reached before then, a browser that read the notice says "Planned maintenance until …", so set it close to the start, not days ahead.
- Check it with `curl -s https://news-api.informedcrew.com/healthz`.

## Tailscale

Tailscale Serve is on. It is tailnet only and proxies to the app on this machine. No Tailscale auth key goes in the app env file.

A laptop or phone opens the Brief only when Tailscale is installed on that device.

If Serve is off, check `tailscale serve status` first. If something else already handles https on 443, stop and leave it. The script may need root, or a user allowed by `tailscale set --operator=deploy`. Then run:

```bash
scripts/tailscale-serve.sh
```

Running it twice is safe.

## SSH tunnel

If Tailscale is not installed on the device, an SSH tunnel reaches the same loopback port. Placeholders only:

```bash
ssh -i <key> -N -L 3001:127.0.0.1:3001 <user>@<vps>
```

Then open `http://localhost:3001`.

## Laptop

Create the shared network once, then use the same compose command with an env file. There is no override file. Copy `mvp/postgres.env.example` to `mvp/postgres.env` (not committed). Export `COMPOSE_PROFILES=informed-news-postgres` when Postgres should start, and point `INFORMED_NEWS_POSTGRES_ENV_FILE` at that copy because the compose default is the VPS path. Placeholders only.

```bash
docker network create nanobot-mem0
docker network create informed-news-db
COMPOSE_PROFILES=informed-news-postgres INFORMED_NEWS_POSTGRES_ENV_FILE=./mvp/postgres.env INFORMED_NEWS_ENV_FILE=./mvp/.env docker compose up -d --build
```

That `--build` is the laptop image only. The VPS live image is the promoted tag, not this build.

## Healthy Brief

With `SEARXNG_URL` set, one topic refresh shows SearXNG results in the Brief. To start that refresh, sign in on Topics, then press Refresh on the Brief. If `REFRESH_INTERVAL_HOURS` is not `off`, startup catch-up also refreshes.

## Public-access checks (Phil)

- `ss -ltnp` shows port 3001 on `127.0.0.1` only.
- A request to the VPS public IP on port 3001 fails.
- Anyone on the private network can open the site at the tailnet URL. Reading the Brief needs a sign-in ([NEWS-365](https://informedcrew.atlassian.net/browse/NEWS-365)): signed out, `curl -s -o /dev/null -w '%{http_code}' <tailnet URL>/api/batches/latest` prints `401`, and `/api/brief/overview` shows only `ok`, `version` and `signedIn: false`. Once the [public API name](#public-api-name-news-422) is up, the API also answers at `news-api.informedcrew.com` (ingest refused there); the app port itself stays loopback.
- Laptop and phone checks need Tailscale installed on each device. They are Phil's to run.

## QA instance

A second Compose project of the same image, for QA walks. It is not a second password on the live instance. The live container, the live volume `informed-news-data`, and `127.0.0.1:3001` stay as they are. This section is the procedure. It does not mean the QA instance has been started.

The QA store starts empty. Do not copy the live volume or any file out of `informed-news-data`.

### Env file

- Path: `/opt/informed-news/qa.env`, owner `deploy:deploy`, mode `600`.
- Create it by copying `mvp/.env.example`. Do not copy `/opt/informed-news/.env`.
- Set owner and mode before editing:

```bash
touch /opt/informed-news/qa.env
chown deploy:deploy /opt/informed-news/qa.env
chmod 600 /opt/informed-news/qa.env
```

- Compose interpolates `$` in env values. A bcrypt `MVP_PASSWORD_HASH` must be single-quoted, or each `$` written as `$$`, or login breaks. Generate the hash the same way `mvp/.env.example` describes, on the VPS. Put only the hash in this file. The password itself does not go in the repo, a pull request, a ticket, or a log.
- Do not set `INFORMED_NEWS_DATA_VOLUME` to `informed-news-data`. That name is the live volume.
- Set `INFORMED_NEWS_INSTANCE=qa` and `POSTGRES_DB=informed_news_qa`. Do not set `POSTGRES_DB` to `informed_news`. That name is the live database. QA refuses to open it.
- The QA app joins the external network `informed-news-db`. It does not create `informed-news-qa-db`. See [Database network](#database-network). `POSTGRES_HOST=postgres` is the live Postgres alias on that network. `POSTGRES_DB` is `informed_news_qa`. Do not set `POSTGRES_DB=informed_news`. QA refuses that database. Do not set `INFORMED_NEWS_DB_NETWORK` or `INFORMED_NEWS_DB_EXTERNAL`. Those names are unused. If an existing `qa.env` already has them, leave those two lines. Do not print the file.
- The QA project includes `compose.postgres.informed-news-qa.yaml`. That file defines no Postgres service. `docker compose --env-file /opt/informed-news/qa.env -p informed-news-qa up postgres` exits with `no such service: postgres`. A bare `up`, naming `app`, `COMPOSE_PROFILES=informed-news-postgres`, and `COMPOSE_PROFILES=informed-news-qa-postgres` do not start Postgres either.
- Do not point QA at `INFORMED_NEWS_POSTGRES_ENV_FILE`. QA does not start Postgres.

Placeholders only:

```bash
COMPOSE_PROJECT_NAME=informed-news-qa
INFORMED_NEWS_ENV_FILE=/opt/informed-news/qa.env
INFORMED_NEWS_DATA_VOLUME=informed-news-qa-data
INFORMED_NEWS_PORT=3002
INFORMED_NEWS_IMAGE=informed-news:qa
SESSION_COOKIE_NAME=mvp_qa_session
REFRESH_INTERVAL_HOURS=off
MVP_PASSWORD_HASH='<bcrypt hash>'
SESSION_SECRET=<long random string>
INFORMED_NEWS_INSTANCE=qa
POSTGRES_USER=informed_news_qa
POSTGRES_PASSWORD=<qa role password>
POSTGRES_DB=informed_news_qa
POSTGRES_HOST=postgres
OLLAMA_API_KEY=
TYPESAFE_API_KEY=
```

`SESSION_COOKIE_NAME` must be `mvp_qa_session` (or another name that is not `mvp_session`). Browsers ignore the port on the same hostname, so a shared cookie name would replace the live login. Unset, the app still uses `mvp_session`.

`INFORMED_NEWS_ENV_FILE` must point at the QA file. If it is left unset, Compose loads `/opt/informed-news/.env` into the QA container.

### Project, volume, and port

From `/opt/informed-news`. The prefixes win over a shell export, so this command cannot pick up the live env file, volume, port, or image tag from the shell:

```bash
COMPOSE_PROJECT_NAME=informed-news-qa \
INFORMED_NEWS_ENV_FILE=/opt/informed-news/qa.env \
INFORMED_NEWS_DATA_VOLUME=informed-news-qa-data \
INFORMED_NEWS_PORT=3002 \
INFORMED_NEWS_IMAGE=informed-news:qa \
docker compose --env-file /opt/informed-news/qa.env -p informed-news-qa up -d --build
```

That command is the first QA start and the build for each release. It builds `informed-news:qa` from the checkout. It does not retag `informed-news:local`. A recreate that only picks up `qa.env`, including turning provider keys on or off for a capped window, uses the command in [Recreate without a build](#recreate-without-a-build). That one does not build and it does not pull.

- Project name: `informed-news-qa`. A second project does not mount `informed-news-data`. With no volume override, project `informed-news-qa` uses volume `informed-news-qa-data`. The prefix sets that name anyway.
- That volume split, and the Postgres include path, need Compose to set `COMPOSE_PROJECT_NAME` from `-p` before it interpolates the file. Checked with Docker Compose v2.40.3. Before the first QA start, run `docker compose --env-file /opt/informed-news/qa.env -p informed-news-qa config` and confirm the volume name is `informed-news-qa-data`. If it is still `informed-news-data`, stop. That Compose build would mount the live volume. Run `docker compose --env-file /opt/informed-news/qa.env -p informed-news-qa config --services`. It must print only `app`. If `postgres` is listed, stop. The include path would have loaded the live Postgres file.
- Host port: `127.0.0.1:3002`, forwarded to port 3001 inside the container. The live publish stays `127.0.0.1:3001`.
- Same Dockerfile. Live and QA both use `compose.yaml`. Project `informed-news` includes `compose.postgres.informed-news.yaml`. Project `informed-news-qa` includes `compose.postgres.informed-news-qa.yaml`, which defines no Postgres service. There is no compose override file. The QA image tag is `informed-news:qa`. A QA build must not retag `informed-news:local`, which is what the live project uses. The running live container keeps its current image, and the next live `docker compose up` does not pick up a QA build. [Live promotion](#live-promotion) is the only step that points `informed-news:local` at a QA image, and it retags. It does not build.

Health check, on the VPS:

```bash
curl -fsS http://127.0.0.1:3002/healthz
```

A ready QA process returns 200. This document does not claim that curl has been run.

### Scheduler

`REFRESH_INTERVAL_HOURS=off` keeps the timer and the startup catch-up off. Refresh only during a capped window.

QA Bot refreshes from the shell header's Refresh button, not a raw POST. Sign in at `/shell/sign-in`: with the email sign-in, or leave the email blank to sign in with the site password alone (`/shell/topics/edit` now 404s signed out), then read the header's status dot and fetch time. If the provider keys are off, Refresh is disabled. Turn the two provider keys on in `/opt/informed-news/qa.env` and recreate the container with the command in [Recreate without a build](#recreate-without-a-build), then press Refresh once. One press starts one fetch. Do not send a raw `POST /api/fetch`. The live env file stays untouched. Keys off remains the standing state outside a capped window.

### Sample stories

QA's provider keys are off, so Refresh is disabled and no new topic stories arrive. `qa-seed` ([NEWS-351](https://informedcrew.atlassian.net/browse/NEWS-351)) writes made-up ones instead. It calls no provider, costs nothing and needs no restart. Run it after the release build and before the browser checks, with no QA tab open: a Like or read mark saved at the same moment could be lost, or undo part of the seeding:

```bash
docker exec -w /app informed-news-qa-app-1 npm run qa-seed --prefix mvp/server -- seed
```

- It prints `Seeded 5 sample stories and 5 filtered ones on <topic> and <topic>.` The topics are the first two QA follows, core ones first.
- The first topic has four stories, one of them behind **More**. The second has one story, from two outlets. The top story on each topic opens as a full story. Three stories have a **Citation checks** line, one each for a quote, a link and a claim. Both topics have cards under **Filtered**.
- Every title starts with `[Sample]` and every link goes to an `example.com` address, which opens nothing useful.
- The stories drop off the topic pages after about two days. Running `seed` again replaces them with fresh, unread ones.
- `clear`, in place of `seed`, removes only the samples, with their read marks, Likes and Not relevants. Run it before a paid refresh, so a Like on a sample does not reach the scoring.
- Less like this on a sample leaves its rule behind, as on any story. If a rule on QA hides a sample, `seed` names the hidden stories and exits 1. Remove the rule on Edit topics and run `seed` again.
- **Filtered out** shows the seeding as the last refresh. The header's last fetch time does not change, and `clear` puts the earlier run back.
- It runs only where `INFORMED_NEWS_INSTANCE=qa`, and refuses the live database name. Unset counts as live. On live it prints `qa-seed refused`, exits 1 and writes nothing.

The samples are topic stories only. They add nothing to Home's story panels or to story pages, which come from agents' posts. They can't stand in for Refresh itself.

### QA briefs

No check in a QA brief may assume QA has fresh stories (Phil, Dec 31, 2026). A brief whose browser checks need topic stories does one of these, and says which near the top:

1. **Samples:** a numbered step runs `qa-seed -- seed`, before the browser checks.
2. **A paid refresh:** for a check of Refresh, triage or summaries themselves. The brief names the providers (TypeSafe and Ollama), allows one Refresh, and has a step that takes the keys out again and recreates the container ([Keys on and off](#keys-on-and-off)), even when a check fails. Grok Bot asks Phil for it before QA starts.

### Recreate without a build

A paid window recreates the QA container so it picks up `qa.env`. Do not pull an image and do not build. The `informed-news:qa` image from the latest QA build stays. From `/opt/informed-news`, the same prefixes as the release build:

```bash
COMPOSE_PROJECT_NAME=informed-news-qa \
INFORMED_NEWS_ENV_FILE=/opt/informed-news/qa.env \
INFORMED_NEWS_DATA_VOLUME=informed-news-qa-data \
INFORMED_NEWS_PORT=3002 \
INFORMED_NEWS_IMAGE=informed-news:qa \
docker compose --env-file /opt/informed-news/qa.env -p informed-news-qa up -d
```

There is no `--build` and no `--pull`. Do not use the release build command for this. That command builds.

### QA Postgres role

Run these steps in a root shell (`sudo -i`), the same way live `docker compose` commands run. Do not prefix `docker` with `sudo`. `sudo`'s default `env_reset` drops `INFORMED_NEWS_QA_PASSWORD` and `PGPASSWORD`, and the script then exits with `INFORMED_NEWS_QA_PASSWORD is required`.

QA logs in as its own role, `informed_news_qa`, not the live one. Postgres itself refuses role `informed_news_qa` on database `informed_news`. The dashboard store refuses to open a pool when `POSTGRES_USER` is `informed_news`, and the app does not open that pool yet. Applying these steps on the VPS needs Phil's approval. Do not print any env file or password.

1. Back up the env files before editing: `cp -a /opt/informed-news/.env /opt/informed-news/.env.bak`, `cp -a /opt/informed-news/qa.env /opt/informed-news/qa.env.bak`, and `cp -a /opt/informed-news/postgres.env /opt/informed-news/postgres.env.bak`. `cp -a` keeps each file's owner and mode. `qa.env` is `deploy:deploy`, so `qa.env.bak` stays deploy-readable and will hold the live password until step 7 removes it. The `.env` and `postgres.env` backups stay `root:root` mode `600` and are not deleted. Do not print the files. Never delete `/opt/informed-news/.env`.
2. Export `INFORMED_NEWS_QA_PASSWORD` in the shell. Do not echo it. Do not write it into `/opt/informed-news/.env` or `/opt/informed-news/postgres.env`.
3. From `/opt/informed-news`, run:

```bash
docker exec -i -e INFORMED_NEWS_QA_PASSWORD informed-news-postgres-1 sh -s < scripts/provision-qa-role.sh
```

   The script is safe to run again. It also revokes `CONNECT` on `informed_news_qa` from `PUBLIC` and grants it only to `informed_news_qa`, so a role other than the QA role, the database owner, or a superuser is refused with `permission denied`. A superuser bypasses every privilege check. That includes `informed_news` while it is the cluster's `POSTGRES_USER`, so Postgres cannot refuse it on `informed_news_qa`. Dropping that superuser access is a separate change.

   **Rerun on the VPS (NEWS-235).** Rerunning this step on the existing volume applies the `PUBLIC` revoke. The server rerun is a separate step and Phil approves it. Do not run it from CI or from a PR. After it runs, check a non-superuser role (not the QA role) with `-d informed_news_qa`. It should fail with `permission denied`.
4. Rewrite `qa.env` so `POSTGRES_USER=informed_news_qa` and `POSTGRES_PASSWORD` is that same QA password. Do not print the file.
5. Recreate QA with the existing command in [Recreate without a build](#recreate-without-a-build). Do not build. Do not delete the server `.env`.
6. Check the role over TCP, not the local socket (the image trusts local sockets). With `INFORMED_NEWS_QA_PASSWORD` still exported and not echoed:

```bash
PGPASSWORD="$INFORMED_NEWS_QA_PASSWORD" docker run --rm --pull never --network informed-news-db -e PGPASSWORD "$(docker inspect -f '{{.Config.Image}}' informed-news-postgres-1)" psql -h postgres -U informed_news_qa -d informed_news_qa -c 'SELECT 1'
```

   The password is the shell environment of `docker`, not an argument. It uses the image Postgres is already running and never pulls, so it cannot fetch the pgvector image ahead of [the move](#move-postgres-to-the-pgvector-image-news-480). This should succeed. The same command with `-d informed_news` should fail with `permission denied`. That message does not include the password. Do not print the password.
7. After the role check and the QA recreate, remove the deploy-readable backup: `rm /opt/informed-news/qa.env.bak`. Do not delete `/opt/informed-news/.env`, `.env.bak`, or `postgres.env.bak`.

### Tailscale Serve

Phil runs this. Do not point the live script at the QA port. `scripts/tailscale-serve.sh` serves `127.0.0.1:3001` on HTTPS 443.

```bash
tailscale serve --bg --https=8443 http://127.0.0.1:3002
tailscale serve status
```

8443 is the QA HTTPS port. It is tailnet only. It is not 443.

### Keys on and off

Provider keys are changed only in `/opt/informed-news/qa.env`. Leave `/opt/informed-news/.env` alone. Live checks stay keys-off.

- Off: `OLLAMA_API_KEY` and `TYPESAFE_API_KEY` empty, as in the placeholder block.
- On, for a capped window: set those two values in the QA file, then run the [recreate command](#recreate-without-a-build) so the container picks them up. Do not build and do not pull.
- Off again: clear the two values and run that same recreate command.

### Teardown

```bash
tailscale serve --https=8443 off
docker compose --env-file /opt/informed-news/qa.env -p informed-news-qa down
docker volume rm informed-news-qa-data
```

`docker volume rm` is optional and names only the QA volume. Never remove `informed-news-data`. Do not run `docker compose down` without `-p informed-news-qa`; that stops the live project. QA `down` does not remove `informed-news-db`.

## Live push stream (NEWS-381)

Home keeps one server-sent events stream open per signed-in tab: `GET /api/stream` ([NEWS-384](https://informedcrew.atlassian.net/browse/NEWS-384)). The server sends `X-Accel-Buffering: no` and `Cache-Control: no-cache, no-transform`, a comment at once, a `: keep-alive` comment every 25 seconds, and `event: bye` after 10 minutes, when the page reconnects at once (that is how a session is checked again). Tailscale Serve is the only proxy in front of QA and live. It passes `text/event-stream` responses through as they are written and does not compress them, so no proxy change is expected. These checks confirm that on QA. Phil runs them; this document does not claim they have passed. The stream needs Postgres (without it the route answers 503 and the page falls back to its 5-minute check).

1. **Deploy** the QA image with NEWS-384 (QA is on `:8443`, see [QA instance](#qa-instance)).
2. **A stream through Tailscale.** Sign in to QA in a browser and copy the two session cookies (`mvp_session` and `mvp_session.sig`, or the name set by `SESSION_COOKIE_NAME`). From a tailnet device:

   ```bash
   curl -sN -H 'Cookie: mvp_session=<value>; mvp_session.sig=<value>' \
     https://srv2083376.tail564951.ts.net:8443/api/stream
   ```

   Expect `: connected` at once and `: keep-alive` every 25 seconds. A `401` means the cookies were not passed. Text that arrives only in bursts means something buffers it.
3. **An event within about 1 s.** With that `curl` still open, post one Breaking item to QA with a QA agent token (see [Agents](INGEST.md#agents); use an id you can remove afterwards). Within about a second, `curl` prints `event: change` and `data: {"kinds":["breaking"]}`, and an open Home on QA shows "↑ 1 new · show". Remove the item afterwards with `POST /api/ingest/breaking/<id>/remove`.
4. **Idle for 10 minutes.** Leave Home open on QA for 10 minutes or more. The chip stays LIVE (the stream ends with `bye` at 10 minutes and reconnects at once), and `curl` shows keep-alives the whole time and `event: bye` at 10 minutes.
5. **A restart.** Restart the QA container (the `up -d` in [Recreate without a build](#recreate-without-a-build), or `docker restart` on the QA app container). The chip shows RECONNECTING…, then LIVE within about 30 seconds. A +N that was showing still shows, and read places do not move.
6. **Live.** Live is reached through the same Tailscale Serve, so it needs no other setting. After the image is promoted, repeat step 2 against `https://srv2083376.tail564951.ts.net/api/stream`.

If step 2 or 3 shows buffering or a dropped stream, record what `tailscale serve status` prints and the `curl` output in NEWS-381 before changing anything.

## Accounts (NEWS-254, NEWS-451)

Accounts are invite-only. Manage them with `npm run users --prefix mvp/server -- <command>`, run like `npm run agents` (`docker exec -w /app informed-news-app-1` on live, `docker exec -w /app informed-news-qa-app-1` on QA; `users:dev` in a local checkout with no build; `--password-stdin` needs `docker exec -i -w /app …`, or the password never reaches it):

- `add --email <email> --name <display name> [--password-stdin]` makes an account. Without `--password-stdin` a password is generated and printed once; send it yourself.
- `list` prints each account: id, email, display name, status (`active` or `disabled <time>`) and created time.
- `disable --email <email>` stops the account signing in. A session it already holds is signed out on its next request. Its follows, read places and private stories stay.
- `enable --email <email>` lets a disabled account sign in again with the password it had. Sessions it held before the disable stay signed out; it must sign in again. Enabling an active account changes nothing.
- `set-password --email <email> [--password-stdin]` sets a new password and signs out every session made with the old one.
- `seed-follow-places [--email <email>]` gives every followed story with no read place the start a new follow gets: only its latest 3 entries count as new (NEWS-468). It is for follows made before v0.109.0 (NEWS-449), which otherwise count every entry. **Run it once on live (and QA) right after deploying the release that adds it.** It never moves a read place that exists and skips hidden stories and stories with no entries, so running it again sets nothing new. It prints `Set a read place on N of M followed stories with none (…)`. M also counts followed stories with no entries yet, which never get a place, so a second run can print `0 of M` with M above 0. That is expected.

A refusal (no account for that email, an email already taken) exits 1 and changes nothing; a usage mistake prints the usage and exits 2.

**Enable does not bring old sessions back** ([NEWS-466](https://informedcrew.atlassian.net/browse/NEWS-466), schema v11). Each account has a session epoch; a session's stamp is made from the password hash and that epoch. Disabling an active account bumps the epoch, so every session it held stays signed out after `enable`, and the account signs in again with its password. Disabling an account that is already disabled does not bump it again, and other accounts' sessions are untouched. If you disabled the account because a password leaked (not just a device lost), still set a new password: the old one signs in again after `enable`.

The admin (the account whose email is `OPERATOR_EMAIL`) can do the same from the site, through these session routes. Any other signed-in account gets `404 { ok: false, error: "not found" }` from all of them, as if they did not exist; signed out is `401`. The admin check reads the account from the database on each request, so an admin whose email changes, or who is disabled, loses them at once. Without a database, or when the account check cannot reach it, they answer `404` to everyone. A session made with the MVP password alone (the Topics form) reads the list but gets `403 { ok: false, error: "sign in with your email to change accounts" }` from every change; sign in with your email on `/shell/sign-in` to make changes.

| Method | Path | Answer |
|--------|------|--------|
| GET | `/api/admin/users` | `{ ok, users }`, oldest first. Each: `id`, `email`, `displayName`, `createdAt`, `disabledAt` (null when active), `admin`, `follows: { stories, topics }` (follow rows, not hides) and `started` (false while the account follows nothing and has no read place; hides do not count) |
| POST | `/api/admin/users` | Body `{ email, displayName }`. `201 { ok, user, password }`: the generated password, shown once. `409` for a taken email (any case), `400` for a bad email or a missing name |
| POST | `/api/admin/users/:id/disable` | `{ ok, user }`. Disabling twice keeps the first time. The admin's own account is `409` |
| POST | `/api/admin/users/:id/enable` | `{ ok, user }` with `disabledAt: null`. Sessions from before the disable stay signed out (NEWS-466) |
| POST | `/api/admin/users/:id/password` | `{ ok, user, password }`: a new generated password, shown once. Sessions made with the old one end. The admin's own account is `409`: use `set-password` for it |

An unknown id is `404 { ok: false, error: "no account with that id" }` for the admin. No answer carries a password hash, and every answer is `Cache-Control: private, no-store`; the store keeps only the bcrypt hash. Create and reset go through one seam (`auth/accountIssuer.ts`) so Supabase Auth ([NEWS-424](https://informedcrew.atlassian.net/browse/NEWS-424)) can replace how a password is made without changing these routes.

## Story categories (NEWS-406)

Stories are tagged with categories by id, and an agent can only name a category that already exists ([INGEST.md](INGEST.md#categories)). On start, the server adds any missing seed category: **World** (`world`), then one per topic in `mvp/server/config/topics-seed.json`, with the topic's id and name, in that file's order. It never renames, re-sorts or deletes a category, so running it again changes nothing, and a category you added keeps its name and place. A seed row whose id is taken, or whose name is taken whatever its case, is skipped. A topic added to the file later gets its place in the file as its sort, so it may tie with, or sort before, a category you added; ties sort by id. The log says `Seeded N story categories` when it added any. If the seed fails, the log says `Category seed failed (…)`, the site carries on without it, and the next start tries again.

Add or list categories with `npm run categories --prefix mvp/server -- <command>`, run like `npm run agents` (`docker exec -w /app informed-news-app-1` on live, `docker exec -w /app informed-news-qa-app-1` on QA; `categories:dev` in a local checkout with no build):

- `list` prints each category: id, name and sort, in display order.
- `add <id> <name> [--sort N]` adds one. The id is lowercase letters and digits joined by hyphens, as a tag slug, up to 200 characters. A longer one is a usage error (exit 2); a longer id that is already stored stays and still works. Without `--sort` it goes last. An id or a name already in use (whatever its case) is refused (exit 1) and nothing changes. A command it doesn't understand prints the usage and exits 2.

There is no rename or delete, and readers have no category editor.

### Admin agents and categories routes (NEWS-453)

The admin (the account whose email is `OPERATOR_EMAIL`) can read agents and categories, turn an agent off or on, and add a category, through the admin API routes below, and from the Agents and Categories & topics pages (`/shell/admin/agents`, `/shell/admin/categories`). Any other signed-in account gets `404 { ok: false, error: "not found" }` from all of these, signed out is `401`, and without a database, or when the account check cannot reach it, they answer `404` to everyone. A session made with the MVP password alone reads but gets `403 { ok: false, error: "sign in with your email to change agents and categories" }` from every change. Every answer is `Cache-Control: private, no-store`.

| Method | Path | Answer |
|--------|------|--------|
| GET | `/api/admin/agents` | `{ ok, agents }`, oldest first. Each: `id`, `name`, `enabled`, `createdAt`, `lastWroteAt` (the time of the newest story entry, Breaking item, Morning card or CFP roundup item it wrote, by that row's own time; null when none) |
| POST | `/api/admin/agents/:name/disable` | `{ ok, agent }`. Its token answers `401` at ingest from now on. Name matches in any case; unknown is `404 { ok: false, error: "no agent with that name" }` |
| POST | `/api/admin/agents/:name/enable` | `{ ok, agent }`. The same token works again; no new secret is made or shown |
| GET | `/api/admin/categories` | `{ ok, categories }`: `id`, `name`, `sort`, in display order |
| POST | `/api/admin/categories` | Body `{ id, name, sort? }`. `201 { ok, category }`. Same rules as `categories add`: `400` for a bad id (its shape, or over 200 characters) or a blank name or a `sort` that is not a whole number, 0 or more; `409` for an id or a name already in use (any case) |

No answer carries a token or its hash. Making a token (`agents add`) and giving one anew (`agents rotate`) stay in the CLI, and `rotate` still does not turn a disabled agent back on. `agents enable --name <name>` does the same as the route. There is no category rename or delete.

### Admin stories routes (NEWS-452)

The admin (the account whose email is `OPERATOR_EMAIL`) can list every story and close, reassign, check now, skip, remove, or set who can see one, or feature one on the landing page, through the admin API routes below and the admin Stories page. It can also make and edit stories (NEWS-522; the table after this one). Any other signed-in account gets `404 { ok: false, error: "not found" }` from all of these, signed out is `401`, and without a database, or when the account check cannot reach it, they answer `404` to everyone. A session made with the MVP password alone reads the list but gets `403 { ok: false, error: "sign in with your email to change stories" }` from every change. Every answer is `Cache-Control: private, no-store`. Close, reassign, check now and skip call the same store functions as `npm run checks` (below), so they follow its rules. Each change answers `{ ok, story }` with the story as the list shows it now; a story id that does not exist is `404 { ok: false, error: "no story with that id" }`, and a removed story is `409` for everything but remove. A body with a field not listed is `400`.

| Method | Path | Answer |
|--------|------|--------|
| GET | `/api/admin/stories` | `{ ok, counts, stories }`, by id, removed stories included. `counts`: `public`, `draft` and `private` (stories not removed: shared, not published yet, and the other ones with an owner), `closed` (closed, not removed), `removed`. Each story: `id`, `title`, `role`, `hubId`, `status`, `visibility` (`shared` or `private`), `draft`, `owner` (`{ id, displayName }` or null), `visibilitySetAt` (when the admin last set it, or null), `agent` (the creator agent `{ id, name }`, or null), `readerWritten` (a reader wrote it in the site), `branches` and `entries` (not removed), `followers`, `lastCheckedAt`, `nextCheckAt`, `removed` (`{ at, reason, by }` or null; `by` is `{ agent, name }` or `{ user, displayName }`), `featured` (the story the landing page features; NEWS-486) |
| GET | `/api/admin/checks` | `{ ok, counts, checks }` (NEWS-401): every story not removed with a next check, oldest first, as `checks list`. `counts`: `missed`, `late`, `due`, `upcoming`. Each check: `id`, `title`, `agentName` (or null), `lastCheckedAt` (or null), `nextCheckAt`, `state`. Admin only (`404` to others), no-store |
| GET | `/api/admin/missing-links` | `{ ok, stories }` (NEWS-547): entries agents posted to shared, open stories in the last 14 days that have no `http(s)` link and no artifact, by story and agent, newest first. Each: `storyId`, `storyTitle`, `agentName`, `entries` (`id`, `headline`, `receivedAt`). Removed and corrected entries are left out. Admin only (`404` to others), no-store. How an agent adds the links: [INGEST](INGEST.md#adding-links-to-a-stored-entry) |
| POST | `/api/admin/stories/:id/close` | Body `{ summary? }`. As `checks close [--summary]`: status closed, no next check, the final summary is `summary` (spaces tidied) or the story's NOW line. No summary and no NOW line is `400`. Adds `summaryGiven` |
| POST | `/api/admin/stories/:id/reassign` | Body `{ to, dryRun?, reason? }`. As `checks reassign --to [--dry-run] [--reason]`. Adds `result` (`reassigned`), `dryRun`, `from`, `to`, `moved` and `skipped`; with `dryRun: true` it answers the same and changes nothing. Already that agent's: `result: "already-owned"` and `owner`. Unknown agent `400`; disabled agent, a reader's story, a story with no creator, or branches that kept being added while it ran (nothing changed, try again) `409` |
| POST | `/api/admin/stories/:id/check-now` | As `checks now`: the next check is now. A closed story is `409` |
| POST | `/api/admin/stories/:id/skip` | As `checks skip`: no next check until an agent sets one |
| POST | `/api/admin/stories/:id/remove` | Body `{ reason }` (trimmed, 1 to 500 characters; else `400`). A soft remove of any story, recorded as removed by the admin's account. Clears its featured mark (NEWS-493). Adds `outcome`: `removed`, or `unchanged` when it was already removed (the first reason and time stay). There is no restore route |
| POST | `/api/admin/stories/:id/visibility` | Body `{ visibility: "shared" }` (clears the owner) or `{ visibility: "private", ownerUserId }` (an existing account; a disabled one is accepted; unknown is `400 { ok: false, error: "no account with that id" }`). Records `visibilitySetAt`; making it private clears its featured mark (NEWS-493); from then on an agent's re-post keeps this owner (INGEST.md, Private stories). A reader's own story stays private to that reader: `409`. A branch, or a hub with branches, cannot be private: `422` |
| POST | `/api/admin/stories/:id/feature` | Body `{}`. Features the story on the landing page ([NEWS-486](https://informedcrew.atlassian.net/browse/NEWS-486)): at most one story is featured, so this clears the mark from any other. Featuring the featured story again keeps it. A private story is `409 { ok: false, error: "a private story cannot be featured" }`. The public read answers from it at once (its cache is cleared) |
| POST | `/api/admin/stories/:id/unfeature` | Body `{}`. Clears this story's featured mark, if it has it; works on a removed or private story too. Then the public read answers `204` until another story is featured |

A draft (a story made on the site and not published) answers `409 { ok: false, error: "the story is a draft; publish it first" }` to all of these but `remove`, which is how the site discards one, and `unfeature`, which changes nothing on it.

**Making and editing stories ([NEWS-522](https://informedcrew.atlassian.net/browse/NEWS-522)).** The same gate: a session made with the MVP password alone can read, and gets `403` from every change. A field that breaks a rule, or correcting an entry already corrected, is `422`; a story that can't be edited now (removed or private) is `409`. These work on shared stories and the admin's drafts.

| Method | Path | Answer |
|--------|------|--------|
| POST | `/api/admin/stories` | Body `{ title, status, nowSummary?, categoryIds?, cadence?, watchInstructions?, hubId?, suggestionId? }`. `201 { ok, id }`: a draft, created by the agent named **Claude runner**, which must exist and be on, or it is `409` |
| GET | `/api/admin/stories/:id` | `{ ok, story }`: what the Edit page shows, with `watchInstructions`, `kept` (fields agents can't change: `title`, `categories`, `cadence`), `draft`, `hub`, `agentName`, `nextCheckAt` and `writers` (who wrote each entry) |
| PATCH | `/api/admin/stories/:id` | Only the fields to change, of `title`, `status`, `nowSummary`, `categoryIds`, `cadence` and `watchInstructions`. A title, categories or cadence that changed is kept from then on |
| POST | `/api/admin/stories/:id/publish` | Body `{}`. Shared from now on, a branch when it was made part of a larger story, and the first check is due at once unless its cadence is empty |
| POST | `/api/admin/stories/:id/entries` | An entry, with the fields of a private story's entry, `corrects` included |
| POST | `/api/admin/stories/:id/entries/:entryId/remove` | Body `{ reason }`. A soft remove, recorded as the admin's |

**Readers' suggestions** (table `story_suggestions`, schema v25). Every change needs an email sign-in, or it is `403`.

| Method | Path | Answer |
|--------|------|--------|
| GET | `/api/suggestions` | `{ ok, limit, suggestions }`: the caller's own, waiting first, then newest first, each `waiting`, `added` or `declined` |
| POST | `/api/suggestions` | Body `{ subject, reason?, link? }` (200, 1000 and 1000 characters; the link is http or https). `409` with three waiting |
| POST | `/api/suggestions/:id/take-back` | Body `{}`. Deletes one of the caller's that still waits |
| GET | `/api/admin/suggestions` | Admin only. `{ ok, counts, suggestions }`, with `from` (the reader's name) and `draftId` |
| POST | `/api/admin/suggestions/:id/decline` | Admin only. Body `{ note? }`, up to 500 characters. `409` when it is already answered or has a draft |

A `suggestionId` on `POST /api/admin/stories` ties the draft to the suggestion, and publishing the draft marks it added. An older server ignores the table, so a draft published while rolled back leaves its suggestion waiting; once back on v25, decline it with a note.

To let agents set a kept field again: `UPDATE stories SET admin_kept = array_remove(admin_kept, 'title') WHERE id = '<id>'` (or `'categories'`, `'cadence'`).

Who wrote a story is not changed by any of these. There is no hard delete or restore: both stay in SQL, by hand. To undo an admin remove: `UPDATE stories SET removed_at = NULL, removed_by_agent_id = NULL, removed_by_user_id = NULL, removed_reason = NULL WHERE id = '<id>'`.

### Public featured story (NEWS-486)

`GET /api/public/featured` is the one story read open signed out, for the landing page's example card ([NEWS-487](https://informedcrew.atlassian.net/browse/NEWS-487)). It takes no session, reads no cookie or body, and sets no cookie. It answers on every host, the public name included. The story is the one the admin featured (`POST /api/admin/stories/:id/feature`, above; schema v13 `stories.featured_at`).

- **200** with exactly these fields: `id`, `title`, `status`, `cadence`, `entryCount` (entries not removed and not dated ahead of now), `firstEntryAt` and `firstEntryPrecision` (the earliest of those; a `day` entry is 00:00 UTC of its day), `nowSummary` (the NOW line), `latestEntryAt` and `latestEntryPrecision` (the newest entry that stands, whatever its label, for the card's "updated" time; `null` with none, NEWS-495), and `entries`: two entries, each `headline`, `label`, `occurredAt`, `precision` and `sources` (`[{ outlet, url }]`). The two are the newest green entry (`official_ruling`, `official`, `on_record`), then the newest amber one (`single_outlet`, `working`, `claim_no_new_evidence`, `claim_no_evidence_shown`). If the story has none of one kind, they are the two newest entries, newest first (fewer when it has fewer). Removed entries, entries dated ahead of now, and entries corrected by an unremoved entry are skipped. Nothing else about the story (body, changes, tags, sources note, thread, owner, writers, categories, branches) is in the answer.
- **204** with no body when no story is featured, or the featured story is private (has an owner) or removed (closed or not). A closed story that is not removed is shown. A story loses its featured mark in the same write that makes it private (the admin's visibility route, an agent's post or re-post, or a reader's own story) or removes it (an agent's or reader's remove, or the admin remove) ([NEWS-493](https://informedcrew.atlassian.net/browse/NEWS-493)). Made shared again, or restored in SQL, it stays off the landing page until the admin features it again.
- **429** `{ error: "too many requests" }` with `Retry-After` (seconds) past 60 reads a minute from one IP (a fixed one-minute window; an IPv6 client counts by its /64). The IP is `req.ip`, which reads `X-Forwarded-For` only through the private-range proxies `trust proxy` already trusts (Caddy, the Docker hop; `isTrustedPeer`), so a client cannot choose its own key with that header. Counters are in memory, at most 10,000 keys (the oldest window is dropped past that), so the limit is not a hard cap for a client with very many addresses; the cache is what keeps load off the database.
- **503** `{ error: "data unavailable" }` when there is no database or it cannot be read.
- Every answer is `Cache-Control: no-store`. The server keeps the answer (a 204 too) in memory for 5 minutes. Featuring or unfeaturing, any other admin story change, and any agent write (ingest post or remove) clear it at once. A change made only in SQL or from a CLI in another process shows within 5 minutes. Reads that arrive while the cache is filling share one database read.
- Only `GET` (and `HEAD`) answer. Any other method, and any other path under `/api/public`, goes to the session guard like the rest of `/api`: `401` signed out.

### Assistant access (NEWS-544, NEWS-545)

`/mcp` on the API is a read-only Model Context Protocol server for a reader's AI assistant ([decision](decisions/2026-12-29-assistant-access.md)). It needs `Authorization: Bearer inrd_…`, an access key the reader makes in Settings, or the access token (`inra_…`) of a Claude app the reader let in (below). It never reads a cookie, and it answers on every host, the public name included. Caddy needs no change: the existing block passes `/mcp` through.

- **Who may use it:** the `OPERATOR_EMAIL` account. `ASSISTANT_ACCESS=everyone` in the env file opens it to every account; any other value, or none, keeps it to the operator. Recreate the container after a change. Taking the setting away also stops the keys other accounts made.
- **Links** in the answers start with the first `CORS_ORIGINS` entry, which is the shell's address, or with the request's own host when that is empty.
- **Answers:** 401 without a working key or token, with where to sign in in `WWW-Authenticate`; 429 with `Retry-After` past 120 requests a minute for one key or connection, or after 30 bad keys in a minute from one address, 403 to a web page, 503 with no database.
- **Keys** are in `assistant_keys` (schema v20): the hash, the account's session stamp and the last-used time. To end every key at once: `DELETE FROM assistant_keys;`.
- **Session routes** behind the Settings box: `GET` and `POST /api/me/assistant-keys`, and `DELETE /api/me/assistant-keys/:id`. An account that may not use this gets 404. A change needs an email sign-in (403).
- **Received time:** `story_entries.received_at` is filled by the database for entries stored from schema v20 on. Older ones stay empty.

Check it after a deploy:

```bash
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://news-api.informedcrew.com/mcp   # 401
```

Then make a key in Settings, run the command it shows, and `claude mcp list` says Connected.

**The sign-in for Claude's own apps** (NEWS-545, [decision](decisions/2026-12-30-claude-apps-sign-in.md)) is OAuth 2.1 with PKCE, on the same server. In Claude, the reader adds the `/mcp` address as a custom connector, and the rest follows from the 401:

| Path | What it does |
|------|------|
| `GET /.well-known/oauth-protected-resource` (and `…/mcp`) | Names `/mcp` and this server as the one that signs readers in |
| `GET /.well-known/oauth-authorization-server` | The two addresses below and what is supported |
| `GET /oauth/authorize` | Checks the ask, then opens `/shell/connect` on the shell with the ask as signed text, good for 10 minutes. Stores nothing |
| `GET`, `POST /api/me/assistant-connect` | The page's own calls, with the reader's session: who asks, and Allow or Don't allow |
| `POST /oauth/token` | A one-time code (60 seconds), or a refresh token, for an access token (1 hour) and the next refresh token (90 days) |
| `DELETE /api/me/assistant-connections/:id` | Turn off |

- **The addresses** are `https://` and `PUBLIC_API_HOST`, on whatever name a request comes in. Empty, they follow the request's own host.
- **One client is accepted:** Claude's published one, `https://claude.ai/oauth/mcp-oauth-client-metadata`, with the callback `https://claude.ai/api/mcp/auth_callback`. Both are fixed in `connections.ts`; nothing is fetched. If Claude ever changes them, connecting ends on "This request can't be used" and the two values need an update.
- **A refresh token works once.** Sent again within 60 seconds it still answers, for a lost reply. Later than that, or a code sent twice, ends the whole connection, and the reader connects again. An address that sends 30 bad codes or tokens in a minute gets 429 for further bad ones; working ones still go through, because every reader's Claude calls from the same few addresses. Access that has simply run out never counts as a bad key on `/mcp`.
- **Tables** (schema v21): `assistant_connections`, `assistant_codes`, `assistant_tokens`, hashes only. To end every connection at once: `DELETE FROM assistant_connections;`. A new `SESSION_SECRET` ends only asks that are waiting for an answer.

Check it after a deploy:

```bash
curl -s https://news-api.informedcrew.com/.well-known/oauth-protected-resource/mcp   # "resource":"https://news-api.informedcrew.com/mcp"
curl -s -o /dev/null -w '%{http_code} %{redirect_url}\n' https://news-api.informedcrew.com/oauth/authorize   # 302 https://news.informedcrew.com/shell/connect
```

Then add the address in Claude, press Allow, and ask what is new in a story.

## Story checks (NEWS-400, NEWS-404, NEWS-411)

Operators steer tracked-story checks with `npm run checks --prefix mvp/server -- <command>`, run like `npm run agents` (`docker exec -w /app informed-news-app-1` on live, `docker exec -w /app informed-news-qa-app-1` on QA; `checks:dev` in a local checkout with no build). The commands are in [INGEST.md](INGEST.md#due-checks): `list`, `now`, `skip`, `close`, and `reassign`.

**Handing a story to another agent** ([NEWS-411](https://informedcrew.atlassian.net/browse/NEWS-411)): `reassign <story id> --to <agent name> [--dry-run] [--reason "…"]`.

1. Run it with `--dry-run` first. It prints the story and each branch that would move (id, from, to, next check, entries by writer), any branch it would skip and why, and "nothing changed".
2. Run it again without `--dry-run`, with a `--reason`. It ends with "Reassigned N stories from … to …".
3. `checks list` now shows the new agent, and the new agent's `GET /api/ingest/due` lists the story when it is due.
4. Stop the old agent's routine for that story. Its re-posts are still accepted on a shared story, but it no longer gets the story on its due read. If it posts a new branch under the hub before it stops, that branch stays its own: reassign the branch by its id.

Who wrote the story and its entries is not changed. A refusal exits 1 and changes nothing; a usage mistake prints the usage and exits 2. Each move is recorded in `story_owner_changes` (schema v9); to see them: `SELECT * FROM story_owner_changes ORDER BY changed_at DESC`. There is no undo command: reassign back to the old agent.

## Feeders

Feeders are plain scripts in `feeders/` that post the site's own feeds through `POST /api/ingest`, run by cron on the VPS host, not in the app image ([DECISIONS.md](DECISIONS.md#2026-12-14--site-feeds-move-off-grok-bot-to-feeders-on-the-vps-news-414)). They ship with each release: `/opt/informed-news` is pinned to a release tag, so moving the checkout to a new tag moves the feeders too. The server does not change. What each card holds is in `docs/feeders/`.

| Feeder | Script | Agent name | Cron (server time, UTC) | Ticket |
|---|---|---|---|---|
| Weather card | `feeders/weather/post.mjs` | Weather feeder | `5 10 * * *` (5:05 AM EST, 6:05 AM EDT), daily | [NEWS-414](https://informedcrew.atlassian.net/browse/NEWS-414) |
| Market card | `feeders/market/post.mjs` | Market feeder | `45 10,11 * * 1-5`; it acts only from 6:40 to 7:15 AM ET, so one of the two runs posts at 6:45 AM ET in either season. Weekends and NYSE holidays post nothing | [NEWS-415](https://informedcrew.atlassian.net/browse/NEWS-415) |
| CFP plain list | `feeders/cfp/post.mjs` | CFP feeder | `*/15 * * * *`, every 15 minutes | [NEWS-416](https://informedcrew.atlassian.net/browse/NEWS-416) |
| Due story checks (Claude runner) | `feeders/runner/run-checks.mjs` | Claude runner | `*/15 * * * *`, every 15 minutes | [NEWS-417](https://informedcrew.atlassian.net/browse/NEWS-417) |
| OSINT card (runner job) | `feeders/runner/run-osint.mjs` | OSINT feeder | `10,25 10,11 * * 1-5`; it acts only from 6:05 to 6:30 AM ET, so it posts at 6:10 AM ET in either season, with 6:25 as a second try | [NEWS-419](https://informedcrew.atlassian.net/browse/NEWS-419) |
| EIA official figure | `feeders/eia/post.mjs` | EIA feeder | `0 18 * * 1-5` (1:00 PM EST, 2:00 PM EDT), weekdays. EIA publishes on Wednesdays, later in a holiday week; the other days post nothing new | [NEWS-34](https://informedcrew.atlassian.net/browse/NEWS-34) |
| BLS official figure | `feeders/bls/post.mjs` | BLS feeder | `30 18 * * 1-5` (1:30 PM EST, 2:30 PM EDT), weekdays. BLS publishes once a month; the other days post nothing new | [NEWS-541](https://informedcrew.atlassian.net/browse/NEWS-541) |
| World events in Breaking | `feeders/world/post.mjs` | World events feeder | `*/5 * * * *`, every 5 minutes | [NEWS-553](https://informedcrew.atlassian.net/browse/NEWS-553) |
| Earthquakes on a story | `feeders/places/post.mjs` | Places feeder | `*/30 * * * *`, every 30 minutes | [NEWS-556](https://informedcrew.atlassian.net/browse/NEWS-556) |
| Story briefs (runner job, off until `BRIEFS=on`) | `feeders/runner/run-brief.mjs` | Brief feeder | `10 12,13 * * *`; it acts only from 8:00 to 8:30 AM ET, so one of the two runs writes at 8:10 AM ET in either season | [NEWS-482](https://informedcrew.atlassian.net/browse/NEWS-482) |

**Node.** The host runs the scripts with its own Node, which must be 22 or later: `node --version`. They use only Node's standard library, so there is nothing to install.

**Env file.** `/etc/informed-news/feeders.env`, owner `root:root`, mode `600`, on the VPS only and never in the repo. The keys are in `feeders/feeders.env.example`; copy it there and fill in the values. Do not print the file.

- `INGEST_BASE_URL`: `http://127.0.0.1:3001` on live (the QA instance is `http://127.0.0.1:3002`).
- One token per feeder (`WEATHER_FEEDER_TOKEN`, …): each feeder posts as its own ingest agent. Mint it with `docker exec -w /app informed-news-app-1 npm run agents --prefix mvp/server -- add --name "Weather feeder"` ([INGEST.md](INGEST.md#agents)), and write the printed token straight into the env file.
- `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`: where a feeder sends its one failure line.
- `FEEDERS_STATE_DIR`: `/var/lib/informed-news-feeders`. Each feeder keeps one small JSON file there (its last success).
- `NWS_USER_AGENT`: the name api.weather.gov sees.

**Cron.** One file, `/etc/cron.d/informed-news-feeders`, owner `root`, mode `644`. Cron runs in the server's zone; check it with `timedatectl` and convert the times above if it isn't UTC. For example:

```cron
5 10 * * * root FEEDERS_ENV_FILE=/etc/informed-news/feeders.env /usr/bin/node /opt/informed-news/feeders/weather/post.mjs >> /var/log/informed-news-feeders/weather.log 2>&1
45 10,11 * * 1-5 root FEEDERS_ENV_FILE=/etc/informed-news/feeders.env /usr/bin/node /opt/informed-news/feeders/market/post.mjs >> /var/log/informed-news-feeders/market.log 2>&1
*/15 * * * * root FEEDERS_ENV_FILE=/etc/informed-news/feeders.env /usr/bin/node /opt/informed-news/feeders/cfp/post.mjs >> /var/log/informed-news-feeders/cfp.log 2>&1
*/15 * * * * root FEEDERS_ENV_FILE=/etc/informed-news/feeders.env /usr/bin/node /opt/informed-news/feeders/runner/run-checks.mjs >> /var/log/informed-news-feeders/runner.log 2>&1
10,25 10,11 * * 1-5 root FEEDERS_ENV_FILE=/etc/informed-news/feeders.env /usr/bin/node /opt/informed-news/feeders/runner/run-osint.mjs >> /var/log/informed-news-feeders/osint.log 2>&1
0 18 * * 1-5 root FEEDERS_ENV_FILE=/etc/informed-news/feeders.env /usr/bin/node /opt/informed-news/feeders/eia/post.mjs >> /var/log/informed-news-feeders/eia.log 2>&1
30 18 * * 1-5 root FEEDERS_ENV_FILE=/etc/informed-news/feeders.env /usr/bin/node /opt/informed-news/feeders/bls/post.mjs >> /var/log/informed-news-feeders/bls.log 2>&1
*/5 * * * * root FEEDERS_ENV_FILE=/etc/informed-news/feeders.env EMBED_URL=$(/opt/informed-news/scripts/embed-url.sh) /usr/bin/node /opt/informed-news/feeders/world/post.mjs >> /var/log/informed-news-feeders/world.log 2>&1
*/30 * * * * root FEEDERS_ENV_FILE=/etc/informed-news/feeders.env /usr/bin/node /opt/informed-news/feeders/places/post.mjs >> /var/log/informed-news-feeders/places.log 2>&1
10 12,13 * * * root FEEDERS_ENV_FILE=/etc/informed-news/feeders.env /usr/bin/node /opt/informed-news/feeders/runner/run-brief.mjs >> /var/log/informed-news-feeders/brief.log 2>&1
```

Create the log directory once: `install -d -m 700 /var/log/informed-news-feeders`.

**Dry run.** `FEEDERS_ENV_FILE=/etc/informed-news/feeders.env node /opt/informed-news/feeders/weather/post.mjs --dry-run` builds the item from the live sources, checks it against the ingest rules, prints it, and posts nothing. A failed check exits 4 and prints why. It needs no token, except the EIA, BLS and Places feeders'. The World events feeder's calls Claude, and that spend counts. Run it before adding a cron line.

**Logs.** Each run writes a line or two to its log: what it posted (`created`, `unchanged`, or `conflict, left as is`) or why it stopped. A card stamped with the run's own times, such as Weather, gets `conflict, left as is` on a second run the same day; that is normal. No token or env value is ever printed.

**Run reports** ([NEWS-551](https://informedcrew.atlassian.net/browse/NEWS-551)). At the end of each run the Weather, Market, CFP, EIA, BLS, World events and Places feeders tell the site how it went ([INGEST.md](INGEST.md#feed-reports)). The admin's Agents page lists them under Feeds, and Home has a line while one is failing or has stopped. A dry run reports nothing. A report lost to a network error or a 5xx is retried once. A report that isn't taken never changes the exit code, and leaves `the run report was not taken (…)` in the log. `HTTP 403` there means the agent's name differs from the one in `feeders/sources.json`; a server older than the feeders answers 404, which is ignored. A missing env file or token can't be reported: a feed that reported before then shows as not running, and one that never did stays at "No report yet", with no line on Home. So after setting a feed up, check that its row leaves "No report yet" after its next run. If the one report of a daily run is lost twice, the feed shows as not running until its next run.

**Source records.** `feeders/sources.json` holds each source's terms, credit, limits and who may see it, and each feed's agent and cron line. A new feeder needs its record first: a test fails when a feeder reads an address with no record, or uses a source whose terms are not settled (Market and CFP are the two exceptions, from before the records). When a cron line changes here, change it there too; the server reads that file from its image, so it needs a deploy.

**Exit codes and the failure line.** On any failure the feeder sends one Telegram line, `informed-news <feeder> feeder failed: <reason>`, with any secret replaced by `[redacted]`. The World events and Places feeders run many times a day, so they send a line for the first failure in a row only; the Feeds box shows the rest. That needs a state folder it can write: without one, every failed run sends its line.

| Exit | Meaning | Failure line |
|---|---|---|
| 0 | Posted (201), already posted with the same content (200), already posted with different content and left as is (409), or nothing to post | No |
| 1 | Unexpected error | Yes |
| 2 | A setting is missing: the env file, `INGEST_BASE_URL`, or the feeder's token (without the env file there is no line to send) | Yes |
| 3 | Source data still missing after one retry; nothing posted | Yes |
| 4 | An item breaks the ingest rules: the feeder's own check before posting (a dry run included), or the site's 422 after the feeder's one fix, where it has one | Yes (not on a dry run) |
| 5 | The site refused the token (401): check the token, or whether the agent is disabled | Yes |
| 6 | The site unavailable (5xx or network) after one retry | Yes |
| 7 | The Claude call failed (runner jobs and the World events feeder) | Yes |

A failed Claude call's line names the HTTP status and Anthropic's error type and, when Anthropic sent one, its error message ([NEWS-470](https://informedcrew.atlassian.net/browse/NEWS-470)), for example `the Claude call was refused (HTTP 400 invalid_request_error: <message>)`. The message has its whitespace collapsed, any env secret replaced by `[redacted]`, and is cut to 200 characters. With no body, or a body that is not JSON, the line keeps the status and type alone. Request headers, the API key and env values are never printed.

**The Claude runner** ([NEWS-417](https://informedcrew.atlassian.net/browse/NEWS-417)) checks the stories due to its own agent ("Claude runner") with Claude and web search, following [STORY_DESK.md](STORY_DESK.md). Each run reads `GET /api/ingest/due`; with nothing due it exits without calling Claude. For each due story (at most `RUNNER_MAX_STORIES` a run, default 4) it reads the story back and its 10 most recent entries (NEWS-420), asks Claude, checks the reply against the ingest rules, posts any new artifacts, then any new entries (with ids in the story's pattern that the site doesn't hold yet), then the story with its new `lastCheckedAt` and `nextCheckAt` and any new links and changed panels, and reads it back to check the post landed. The story goes last, so a failed entry leaves it due. A reply that breaks the rules is not posted, except for its parts:

- **Watch instructions** ([NEWS-522](https://informedcrew.atlassian.net/browse/NEWS-522)). What the admin wrote on the story's Edit page comes with the story read, and goes to Claude at the top of that story's message. The house rules still win over it. Only the runner gets it, for the stories it checks.
- **The top of the story page** ([NEWS-523](https://informedcrew.atlassian.net/browse/NEWS-523)). Every check posts a `check` panel (`<story id>:p-check`) with the story: how many searches it made, the sites its results came from, the entries it added and its state line. A line that can't be used is left out, `runner.log` says `<story id>: dropped the state line: <why>`, and the summary line ends with `no state line`; the page then shows no line until the next check. To take a story's line and record off the page: `DELETE FROM story_panels WHERE id = '<story id>:p-check';` (the next check writes a new one).
- **Tags, links, artifacts and panels** ([NEWS-516](https://informedcrew.atlassian.net/browse/NEWS-516), [decision](decisions/2026-12-26-runner-check-parts.md)). A bad one is dropped, `runner.log` says `<story id>: dropped <part>: <why>`, and the rest of the check is posted. A bad entry, NOW line or status, an unknown field, or an entry left with no source or artifact refuses the whole reply. To choose links and tags, Claude is shown every story that is shared and not removed (read once a run); private stories are never shown. If that list can't be read, the log says so and the run goes on with no new links. An artifact's id comes from its link (`runner:artifact:<hash>`), so a record is stored once; one another agent stored is attached under that agent's id. If the site still refuses the story post for its links, artifacts or panels, the story is posted without them and the log says so.
- **Taking off a wrong link, story artifact or panel row.** A panel row: the next check can drop it, or any agent posts the panel again without it. A link or an artifact on the story itself can only be taken off in the database, for example `DELETE FROM story_links WHERE from_story_id = '<from story id>' AND to_story_id = '<to story id>';` or `DELETE FROM story_artifacts WHERE story_id = '<story id>' AND artifact_id = '<artifact id>';`.
- **House rules come from the checkout.** The runner reads `docs/STORY_DESK.md` and its own code from `/opt/informed-news`, so a change to either is live at the next cron run after the checkout moves, whatever version the site runs.
- **Settings** (in the feeders env file): `RUNNER_TOKEN`, `ANTHROPIC_API_KEY` (Phil's key, placed on the VPS only on his yes), `RUNNER_MODEL`, `RUNNER_DAILY_CAP_USD`, and the model's prices `RUNNER_PRICE_INPUT_PER_MTOK`, `RUNNER_PRICE_CACHE_READ_PER_MTOK`, `RUNNER_PRICE_OUTPUT_PER_MTOK` and `RUNNER_PRICE_SEARCH_PER_1K` from Anthropic's pricing page. Phil's values (Dec 14, 2026) are in `feeders/feeders.env.example`: `claude-sonnet-5-5`, a $5 daily cap, and $2 per million input tokens, $0.10 per million cache hits, $10 per million output tokens and $10 per 1,000 searches. Searches count toward the cap. It also needs `FEEDERS_STATE_DIR`. A missing one exits 2 before anything is fetched.
- **Spend cap.** Each Claude answer's cost (from its token and search counts and those prices) is added to `spend.log` in the state directory (one line per answer, `<ET day> <dollars> <job>`; lines from before NEWS-482 have no job; append-only, so jobs running at once can't lose each other's spend), by ET day. Every runner job (story checks, OSINT and briefs) and the World events feeder count toward the same cap. Once the day's spend reaches `RUNNER_DAILY_CAP_USD`, no more Claude calls are made that day: due stories wait, and one Telegram line says so (once a day). One call can take the day a little past the cap. To see today's spend: `grep "^$(TZ=America/New_York date +%F) " /var/lib/informed-news-feeders/spend.log | awk '{s+=$2} END {print s}'`; for one job, end it with `awk '$3=="brief" {s+=$2} END {print s}'`. The file grows by up to a few hundred lines a day; it can be emptied at any time outside a day you care about.
- **One run at a time.** A run holds `runner.lock` in the state directory and touches it before each story and after each Claude answer (one story's Claude call is cut off after 12 minutes); a run that finds it touched less than 30 minutes ago is skipped, and an older lock is taken over. A run starts no new story after 20 minutes; the rest wait for the next run.
- **Dry run** calls Claude (and counts its spend), prints the story post, artifacts and entries it would make, and posts nothing. A new artifact whose link another agent has stored prints with the runner's id; a real check would use the stored one. Every check, dry or real, logs `<story id>: Claude cost $<dollars>`.
- **Dry run of a change before it merges:** run it from a second checkout, so cron keeps using the first: as `deploy`, `git -C /opt/informed-news fetch origin <branch> && git -C /opt/informed-news worktree add --detach /tmp/runner-try FETCH_HEAD`; as root, the dry-run command below with `/tmp/runner-try/feeders/runner/run-checks.mjs`; then as `deploy`, `git -C /opt/informed-news worktree remove /tmp/runner-try`.
- **Dry run on named stories** ([NEWS-510](https://informedcrew.atlassian.net/browse/NEWS-510)): `FEEDERS_ENV_FILE=/etc/informed-news/feeders.env node /opt/informed-news/feeders/runner/run-checks.mjs --dry-run --story <story id> --story <story id>` checks those stories, in that order, whether or not they are due and whichever agent owns them. Use it to see how the runner does on a Story Desk story before handing it over. It skips the due list and `RUNNER_MAX_STORIES`, and changes neither the stories nor who owns them. Its Claude calls count toward the daily spend cap; once the cap is reached it stops, exits 0 and says how many stories were left. It holds the same lock as the cron run: if a run is going it prints `already running` and checks nothing, and a cron run that starts meanwhile is skipped. An id the site doesn't have, or a private story of another agent, fails that check and the run exits non-zero. `--story` without `--dry-run`, or with no id, exits 2 before anything is read.
- **A failure** (Claude, a refused reply, a refused or taken entry id, the site, or a read-back that doesn't show the new check) skips that story, the other due stories still go, and the run sends one Telegram line naming each failed story and exits non-zero. A failed story stays due and is tried again on the next run.
- **Handing stories over.** First, the site must run a release with [NEWS-420](https://informedcrew.atlassian.net/browse/NEWS-420) (the agent read of a story's recent entries), so the runner sees Story Desk's timeline: `curl -s -H "Authorization: Bearer <runner token>" "http://127.0.0.1:3001/api/ingest/story/<id>/entries?limit=1"` answers `{ "storyId", "items" }`, not a 404 `not found`. (Without it the runner falls back to the latest entry plus its own posts, and `runner.log` shows `no recent-entries read (404); using the fallback` for each story it checks.) Then mint the agent (`docker exec -w /app informed-news-app-1 npm run agents --prefix mvp/server -- add --name "Claude runner"`), then move each story with `checks reassign` ([Story checks](#story-checks-news-400-news-404-news-411)): `--dry-run` first, then with `--reason`. Pilot: `us-borders` first; watch its due checks in `runner.log` and on the site, then reassign the other three. At each story's reassign, switch off Story Desk Bot's site post for that story (clean cut, no parallel running).
- **The OSINT job** ([NEWS-419](https://informedcrew.atlassian.net/browse/NEWS-419), [feeders/osint.md](feeders/osint.md)) uses the same Claude settings, spend cap and lock rules (its lock is `osint.lock`), with its own token, `OSINT_FEEDER_TOKEN`. Its web search reads only the sites in `feeders/osint/sources.json`. Weekdays only; it posts once a day (`osint.json` remembers the day). For a manual try: `--dry-run --any-time`. To set it up: mint the agent (`docker exec -w /app informed-news-app-1 npm run agents --prefix mvp/server -- add --name "OSINT feeder"`) and put its token in `OSINT_FEEDER_TOKEN`. **Add its cron line only at the clean cut, when News Desk's OSINT card step is switched off:** the job skips a day only when News Desk's card is already on the site, so a bot card posted after 6:10 would make two. Until then, use `--dry-run`.
- **The briefs job** ([NEWS-482](https://informedcrew.atlassian.net/browse/NEWS-482), [feeders/brief.md](feeders/brief.md)) writes the brief in a story's NOW box with Claude Opus. It uses the runner's `ANTHROPIC_API_KEY`, spend cap and lock rules (its lock is `brief.lock`), with its own token, model, prices and daily limit: the `BRIEF_…` settings in `feeders/feeders.env.example`. A missing one exits 2.
  - **It is off** until `BRIEFS=on` is in the env file. Off, a run logs `briefs are switched off` and exits 0. A dry run works while it is off.
  - **When it runs:** 8:10 AM ET (Phil, Dec 29, 2026), so it can't take the morning cards' share of the daily cap. The job acts only from 8:00 to 8:30 AM ET, so the cron line needs no flag and no hour check: 12:10 UTC is 8:10 AM in New York in summer and 13:10 UTC in winter, and the other run logs `outside 8:00 to 8:30 AM ET` and exits 0 ([NEWS-543](https://informedcrew.atlassian.net/browse/NEWS-543)).
  - **A cron line from before NEWS-543** (an hour check and `--any-time`) keeps working. To replace it, move the checkout to a release with NEWS-543 first, then change the cron line: older code skips an 8:10 run that has no `--any-time`. Put the old line back before moving the checkout to an earlier release: copy it from `git show v0.150.0:docs/RUNBOOK.md`, with the backslash in `\%H`, because cron reads a bare `%` as a line break.
  - **To set it up:** deploy the server, then the shell, then move the checkout (an older server refuses the panel with a 422; an older shell shows no brief). Mint the agent (`docker exec -w /app informed-news-app-1 npm run agents --prefix mvp/server -- add --name "Brief feeder"`), put its token in `BRIEF_FEEDER_TOKEN`, and add the other `BRIEF_…` lines. Add the cron line only then: with no token, each of the two daily runs exits 2 and alerts, switched on or not.
  - **Test briefs:** `FEEDERS_ENV_FILE=/etc/informed-news/feeders.env node /opt/informed-news/feeders/runner/run-brief.mjs --dry-run --story <story id> --story <story id>` prints each brief with the label, entries and source links behind every point, and posts nothing. It calls Claude, so it counts toward the $1 daily limit and the runner's cap; the run stops at either and says how many stories were left. `--dry-run --any-time` does the stories that are due. Phil reads 20 test briefs before `BRIEFS=on` (his decision, Dec 29, 2026).
  - **A failure** (a refused reply, Claude, or the site) leaves the earlier brief up and sends one Telegram line, `informed-news brief failed: <story id> (<reason>). An earlier brief stays up`.
  - **To take briefs off the site,** first turn the job off (`BRIEFS=`), then: `DELETE FROM story_panels WHERE id = '<story id>:p-brief';`, or `DELETE FROM story_panels WHERE kind = 'brief';` for all of them.
- **The runner never closes a story.** The operator closes one with `docker exec -w /app informed-news-app-1 npm run checks --prefix mvp/server -- close <story id>`.

**The Market feeder's mover list** is `feeders/market/movers.json` in the checkout (empty in the repo), or the file named by `MARKET_MOVERS_FILE`. For a manual try outside its window: `--dry-run --any-time`. The NYSE holiday list (`feeders/lib/nyse.mjs`) covers 2026 to 2028; add the next year before it starts, or the feeder fails with a line saying so.

**CFP's first run** posts only the last 24 hours of the feed and marks the rest seen (the feed holds about 1,900 items, back to 2021). It needs `FEEDERS_STATE_DIR` (it exits 2 without it). Its seen list is `cfp.json` in the state directory; deleting that file makes the next run a first run again. Nothing posts CFP to the site today, so the CFP cutover has no bot post to switch off; News Desk's Telegram CFP routine stays. Each run with new items also reads CFP's homepage once for the stories' own source links ([NEWS-436](https://informedcrew.atlassian.net/browse/NEWS-436), [feeders/cfp.md](feeders/cfp.md)); if the homepage fails or has no headline links, the run writes one line to its log and still posts, with CFP links where no source is found. Watch the log for that line after a CFP site change.

**The EIA feeder** ([NEWS-34](https://informedcrew.atlassian.net/browse/NEWS-34), [feeders/eia.md](feeders/eia.md)) keeps one row in the Official figures panel of the story named by `EIA_STORY_ID`. To set it up: mint the agent (`docker exec -w /app informed-news-app-1 npm run agents --prefix mvp/server -- add --name "EIA feeder"`), put its token in `EIA_FEEDER_TOKEN` and the story's id in `EIA_STORY_ID`, then run it with `--dry-run`. Its dry run reads the story, so it needs both settings. `nothing to post: the story already shows the week ending <date>` is normal on most days. A missing setting, or a story that is removed, not there, or private to another agent, exits 2. To take the panel off a page, first turn the feeder off, then: `DELETE FROM story_panels WHERE id = '<story id>:p-official';`.

**The BLS feeder** ([NEWS-541](https://informedcrew.atlassian.net/browse/NEWS-541), [feeders/bls.md](feeders/bls.md)) does the same with US inflation, for the story named by `BLS_STORY_ID`. Set it up the same way: mint the agent "BLS feeder", put its token in `BLS_FEEDER_TOKEN` and the story's id in `BLS_STORY_ID`, then run it with `--dry-run`. `BLS_STORY_ID` must not be the EIA feeder's story. The site must run a release with NEWS-541 before the cron line goes in: an older server refuses the row's `note` with a 422, and a dry run does not show that. BLS allows 25 requests a day from one address without a key, and each run, dry or real, makes two; past that the failure line says the daily threshold was reached, and the next day's run works again. `nothing to post: the story already shows <month>` is normal on most days.

**The World events feeder** ([NEWS-553](https://informedcrew.atlassian.net/browse/NEWS-553), [feeders/world.md](feeders/world.md)) puts events that two news outlets report, or USGS or the National Hurricane Center reports, in What's moving. It uses the Claude runner's `ANTHROPIC_API_KEY`, model, prices and daily cap, with its own token and daily limit. The [local model](#embed-worker-news-481) groups the posts first, so Claude is asked less ([NEWS-554](https://informedcrew.atlassian.net/browse/NEWS-554)). To set it up, once the site runs its release (an older server doesn't know the feed):

1. The host needs to reach `public.api.bsky.app`, `earthquake.usgs.gov` and `www.nhc.noaa.gov`. None needs a key. As root, `/opt/informed-news/scripts/embed-url.sh` prints the local model's address, such as `http://172.20.0.2:8080`, and `curl -s "$(/opt/informed-news/scripts/embed-url.sh)/health"` says `ok`. The model has no published port, so the host uses its container's own address, looked up at each run.
2. Mint the agent `World events feeder` and write its token into the env file as `WORLD_FEEDER_TOKEN`. Add `WORLD_AUDIENCE=admin` and `WORLD_DAILY_LIMIT_USD=1`. Remove any `MTS_…` lines.
3. Run it as root: `FEEDERS_ENV_FILE=/etc/informed-news/feeders.env EMBED_URL=$(/opt/informed-news/scripts/embed-url.sh) node /opt/informed-news/feeders/world/post.mjs --dry-run`. A dry run gives about 300 posts their vectors first, which takes about a minute. It prints what the last 12 hours would have given and posts nothing. The log has a line per event with Claude's verdict (`new`, `known` or `minor`) and the outlets, and the cost of each call.
4. Add the cron line. The first run takes up only events with a report from the last 2 hours.

**To open it to every reader** after the trial, set `WORLD_AUDIENCE=all`. Items posted before stay for the admin only.

**What each run did** is one line in `world.log`: `5 group(s) formed by meaning, 1 known and 1 minor (local), 0 waiting, 3 sent to Claude (9 posts), Claude cost $0.0081`. A `known (local)` or `minor (local)` line names each group skipped and the event that covers it: a posted headline, or one Claude called known or minor before. Groups wait up to `WORLD_WAIT_MINUTES` (15 when it is not set), so one call covers several ([NEWS-557](https://informedcrew.atlassian.net/browse/NEWS-557)); `0` asks at once and costs more. `the local model can't be used (…); posts are matched by shared words` means the run went on without the model, which costs a little more; on every run, check the model as in step 1. `it took too long` on a first run is normal: the next run carries on where it stopped.

**To take an outlet off,** remove its line in `feeders/world/outlets.mjs` and move the checkout. `<handle> gave no posts of its own` in `world.log` on every run means that account was renamed, lost its verified mark or went quiet. Fewer than 12 of the 18 answering fails the run.

**Its spend today:** `grep "^$(TZ=America/New_York date +%F) " /var/lib/informed-news-feeders/spend.log | awk '$3=="world" {s+=$2} END {print s}'`. At its limit, news events stop until midnight ET and the agencies' reports go on; `world.log` says so.

To take back what it posted, remove each item with its token ([INGEST.md](INGEST.md#corrections-and-soft-removes)).

**The Places feeder** ([NEWS-556](https://informedcrew.atlassian.net/browse/NEWS-556), [feeders/places.md](feeders/places.md)) keeps the Earthquakes card on the stories in `feeders/places/areas.mjs`, today the Iran story. The server and the shell must both run a release with NEWS-556 before the cron line goes in: an older server stores the card but never shows it, and with an older shell a quake on the card would show in neither place. If the shell is rolled back past it, comment the cron line out and delete the card (below). The host already reaches `earthquake.usgs.gov` for World events. To set it up: mint the agent `Places feeder`, write its token into the env file as `PLACES_FEEDER_TOKEN`, run it with `--dry-run` (it reads the story, so it needs the token), then add the cron line. `nothing to post: every card already shows what USGS lists` is normal on most runs. A story in the file that is removed, not there, or private to another agent exits 2. To take the card off a page, first take the story out of `areas.mjs` (or turn the feeder off), then: `DELETE FROM story_panels WHERE id = '<story id>:p-quakes';`.

**Turning a feeder off.** Comment out its cron line. The site then shows the feed as not running, on Home too. To clear that for a feed turned off on purpose: `DELETE FROM feed_reports WHERE feed = '<id in feeders/sources.json>';` (it then reads "No report yet"). To stop it posting at all, also disable its agent: `docker exec -w /app informed-news-app-1 npm run agents --prefix mvp/server -- disable --name "<agent name>"`.

**Clean cut.** When a feeder goes live, the old bot's site post for that card is switched off at the same time, with no parallel running (Phil, Dec 14, 2026). The bot's Telegram brief stays. Cutover is an ops step after merge, on Phil's go: mint the agent, install the env file and the cron line, run the dry run, then switch the bot's site post off.

## Database network

`informed-news-db` is an external network. Neither the live project nor the QA project creates it, and `docker compose down` does not remove it. Live `down` can run while the QA app is attached. QA `down` can run while live Postgres and the live app are attached. Each project stays connected to the network the other did not tear down.

The VPS already has this network. Do not create a second one. On a new machine, create it once before the first `up`:

```bash
docker network create informed-news-db
```

Confirm it before the first `up` after this change:

```bash
docker network inspect informed-news-db
```

If that inspect fails, create the network with the command above. Do not run `docker network rm informed-news-db` while Postgres or either app is attached. Applying this on the VPS waits for Phil's approval. This repo change does not SSH, does not edit the server `.env`, and does not delete it.

## Postgres env

Postgres runs on the VPS as container `informed-news-postgres-1` (`pgvector/pgvector:1.0.0-pg16-trixie`, 512 MB cap; it was `postgres:16-alpine` until [the move](#move-postgres-to-the-pgvector-image-news-480)) on network `informed-news-db`, with databases `informed_news` (live) and `informed_news_qa`, and no published port. The app applies its own schema on startup.

This section is the env layout. Changing it on the VPS waits for Phil's approval; this document does not SSH, edit the server `.env`, or delete it.

Create `/opt/informed-news/postgres.env`, owner `root:root`, mode `600`, by copying `mvp/postgres.env.example` and setting the three values from the live `.env`: `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB=informed_news`. Copy the three lines exactly as written in the live `.env`, including any quotes or `$$`. Compose reads `postgres.env` with the same `$` rules, so the value is unchanged. Do not add any other key. Do not print the values. Compose passes this file only to the Postgres container. The app keeps the full `.env`.

Before the next live `docker compose up` or `docker compose down`, add `COMPOSE_PROFILES=informed-news-postgres` to `/opt/informed-news/.env`. Leave owner `root:root` and mode `600`. Do not print the file. Without that line, `up` does not start Postgres, and `down` can stop the container that is already running.

Set `INFORMED_NEWS_POSTGRES_ENV_FILE=/opt/informed-news/postgres.env` only if the file is not at that default path. The default in compose is that path. Leave `INFORMED_NEWS_POSTGRES_IMAGE` unset on the VPS, except to [put off or undo the move to pgvector](#move-postgres-to-the-pgvector-image-news-480). CI sets it to the same image on `mirror.gcr.io`.

After that, `docker compose config --services` includes `app` and `postgres`. Check key names on the postgres service only. The keys are `POSTGRES_USER`, `POSTGRES_PASSWORD`, and `POSTGRES_DB`. Do not print the rendered config.

`scripts/pg-dump.sh` runs `docker compose exec -T postgres pg_dump` from the checkout, which sees the service when `COMPOSE_PROFILES=informed-news-postgres` is in the live env file. Its cron is in [Postgres backups](#postgres-backups-news-428).

## Move Postgres to the pgvector image (NEWS-480)

The Postgres image is `pgvector/pgvector:1.0.0-pg16-trixie`: the same Postgres 16 with the `vector` extension available ([decision](decisions/2026-12-18-local-embeddings.md)). A volume made by `postgres:16-alpine` moves to it **once**, with the steps below. Phil approves this. Do not run it from CI or from a pull request.

**Why it is not just a restart.** Alpine and Debian sort text differently, and the dashboard's ids are text. After the swap the rows are all there, but the text indexes are in the wrong order until they are rebuilt. In a test database of made-up ids, almost half of the lookups by id missed a row that was there, and Postgres logged no warning. In that state the app could also store the same id twice. So both apps stay stopped until `REINDEX` has finished.

**Do this before the first live `up` on a checkout that has this section.** Until the new image is on the server, every live `docker compose up -d --no-build --pull never` (so also [Live promotion](#live-promotion) and its Rollback) stops with `No such image: pgvector/pgvector:…`. That is the guard against an accidental swap, so **do not pull the image on its own**. To put the move off and still deploy, add `INFORMED_NEWS_POSTGRES_IMAGE=postgres:16-alpine` to `/opt/informed-news/.env`, and remove it before the move.

Pick a quiet time: not around 2:15 AM ET (the backup) or the morning brief window (from 6:30 AM ET). Live and QA are down for a minute or two. Move the checkout first ([Update](#update)). Then, from `/opt/informed-news` in a root shell (`sudo -i`), with no `COMPOSE_*` or `INFORMED_NEWS_*` variable exported, paste this with its parentheses:

```bash
(
set -euo pipefail
image=pgvector/pgvector:1.0.0-pg16-trixie
qa() { docker compose --env-file /opt/informed-news/qa.env -p informed-news-qa "$@"; }
sql() { docker compose exec -T postgres psql -X -U informed_news -v ON_ERROR_STOP=1 -At -d "$@" </dev/null; }
counts() {
  for db in informed_news informed_news_qa; do
    sql "$db" -c "select current_database(), (select version from dashboard_schema_version), (select count(*) from stories), (select count(*) from story_entries), (select count(*) from users)"
  done
}
trap 'status=$?; if [ "$status" -ne 0 ]; then echo "STOPPED (exit $status). Read \"If it stops\" in the RUNBOOK before starting either app." >&2; fi' EXIT

docker compose config --images | grep -qxF "$image" || { echo "stop: compose does not name $image" >&2; exit 1; }
docker pull "$image"
docker compose stop app
qa stop app

before=$(counts)
stamp=$(date -u +%Y%m%dT%H%M%SZ)
for db in informed_news informed_news_qa; do
  dump="/var/backups/informed-news/before-pgvector-$db-$stamp.dump"
  (umask 077; docker compose exec -T postgres pg_dump -U informed_news -Fc "$db" </dev/null >"$dump")
  [ "$(head -c 5 "$dump")" = PGDMP ] || { echo "stop: bad dump $dump" >&2; exit 1; }
  ls -lh "$dump"
done

docker compose up -d --no-build --pull never --no-deps --wait postgres
for db in $(sql postgres -c "select datname from pg_database where datallowconn and not datistemplate"); do
  sql "$db" -c "reindex database \"$db\""
done
for db in informed_news informed_news_qa; do
  sql "$db" -c "create extension if not exists vector"
  sql "$db" -c "create extension if not exists amcheck"
  sql "$db" -c "select current_database(), count(*) || ' indexes checked', max(bt_index_check(c.oid, true)::text) from pg_class c join pg_am a on a.oid = c.relam where a.amname = 'btree' and c.relkind = 'i' and c.relpersistence = 'p'"
  sql "$db" -c "drop extension amcheck"
  sql "$db" -c "select current_database(), 'pgvector ' || extversion, '[1,2,3]'::vector <-> '[3,2,1]' from pg_extension where extname = 'vector'"
done

after=$(counts)
printf 'before\n%s\nafter\n%s\n' "$before" "$after"
[ "$before" = "$after" ] || { echo "stop: counts differ" >&2; exit 1; }
docker compose start app
qa start app
echo "MOVED: Postgres is on $image"
)
```

It passes when the last line is `MOVED: …`. The `indexes checked` and `pgvector 1.0.0` lines appear for both databases, and the before and after lines (database, schema version, stories, entries, users) are the same. Then check `curl -fsS http://127.0.0.1:3001/healthz` and the same on port `3002`, and open a story on live and on QA.

- The `vector` extension stays created in both databases. Only a superuser can create it, and the QA role is not one, so the app never does. The [embed worker](#embed-worker-news-481) keeps its vectors in `item_vectors`, which it makes itself.
- `ALTER DATABASE … REFRESH COLLATION VERSION` does not work on these databases (`invalid collation version change`, because Alpine recorded no version). Skip it. It also means Postgres will not warn if a later image sorts text differently, so **any change of the Debian release in the tag needs the same stop, `REINDEX` and check**.
- A dump made after the move contains `CREATE EXTENSION vector`, so it restores only into this image. The [restore drill](#restore-drill) runs there already.
- A laptop volume made by the Alpine image needs the same `REINDEX`.

**If it stops.** Before the `up`, the database has not changed (going back to Alpine has also dropped the vectors and the extension by then; the site does not need them, and a superuser's `create extension if not exists vector` in each database lets the embed worker make them again): run `docker compose start app` and the QA `start app`. The new image may already be on the server by then, which removes the guard above, so run `docker image rm pgvector/pgvector:1.0.0-pg16-trixie` if the move will wait. After the `up`, leave both apps stopped, fix the cause and paste the block again. It is safe to repeat: it makes new dumps with a new time in the name and never deletes the first ones.

**Going back to Alpine** needs the same rebuild, and it drops the embed worker's vectors (NEWS-481), which are made again if you move back. With no pgvector the worker only waits, and says so in the log; the site is not affected. Add `INFORMED_NEWS_POSTGRES_IMAGE=postgres:16-alpine` to `/opt/informed-news/.env`, then:

```bash
(
set -euo pipefail
qa() { docker compose --env-file /opt/informed-news/qa.env -p informed-news-qa "$@"; }
sql() { docker compose exec -T postgres psql -X -U informed_news -v ON_ERROR_STOP=1 -At -d "$@" </dev/null; }
counts() {
  for db in informed_news informed_news_qa; do
    sql "$db" -c "select current_database(), (select version from dashboard_schema_version), (select count(*) from stories), (select count(*) from story_entries), (select count(*) from users)"
  done
}
trap 'status=$?; if [ "$status" -ne 0 ]; then echo "STOPPED (exit $status). Read \"If it stops\" in the RUNBOOK before starting either app." >&2; fi' EXIT

docker compose config --images | grep -qxF postgres:16-alpine || { echo "stop: compose does not name postgres:16-alpine" >&2; exit 1; }
docker image inspect postgres:16-alpine >/dev/null
docker compose stop app
qa stop app

before=$(counts)
stamp=$(date -u +%Y%m%dT%H%M%SZ)
for db in informed_news informed_news_qa; do
  dump="/var/backups/informed-news/before-alpine-$db-$stamp.dump"
  (umask 077; docker compose exec -T postgres pg_dump -U informed_news -Fc "$db" </dev/null >"$dump")
  [ "$(head -c 5 "$dump")" = PGDMP ] || { echo "stop: bad dump $dump" >&2; exit 1; }
  ls -lh "$dump"
done

for db in informed_news informed_news_qa; do
  sql "$db" -c "drop table if exists item_vectors"
  sql "$db" -c "drop extension if exists vector"
done
docker compose up -d --no-build --pull never --no-deps --wait postgres
for db in $(sql postgres -c "select datname from pg_database where datallowconn and not datistemplate"); do
  sql "$db" -c "reindex database \"$db\""
done
for db in informed_news informed_news_qa; do
  sql "$db" -c "create extension if not exists amcheck"
  sql "$db" -c "select current_database(), count(*) || ' indexes checked', max(bt_index_check(c.oid, true)::text) from pg_class c join pg_am a on a.oid = c.relam where a.amname = 'btree' and c.relkind = 'i' and c.relpersistence = 'p'"
  sql "$db" -c "drop extension amcheck"
done

after=$(counts)
printf 'before\n%s\nafter\n%s\n' "$before" "$after"
[ "$before" = "$after" ] || { echo "stop: counts differ" >&2; exit 1; }
docker compose start app
qa start app
echo "BACK: Postgres is on postgres:16-alpine"
)
```

The `before-pgvector-…` and `before-alpine-…` dumps are outside the nightly retention, so nothing deletes them. Remove them by hand once live and QA have been fine for a couple of weeks.

## Embed worker (NEWS-481)

It gives each story entry, Breaking item and CFP item a vector ([how it works](decisions/2026-12-27-embed-worker-design.md)). The search box uses them to find updates by meaning (NEWS-533). It has two parts:

- **The worker**, inside the app. It is off until `EMBED_URL` is set. Once a minute it looks for items with no vector and works through them, newest first.
- **The model**, in a container of its own: Compose project `informed-news-embed`, file `compose.embed.yaml`. Live and QA share it. It has no published port and no internet access, and it is held to 1 CPU and 1 GB of memory.

Phil approves switching it on. Postgres must be on the [pgvector image](#move-postgres-to-the-pgvector-image-news-480) first. Run everything from `/opt/informed-news` in a root shell (`sudo -i`), with no `COMPOSE_*` or `INFORMED_NEWS_*` variable exported.

**Start the model.** Both sites must already run a release with NEWS-481, because each site's own `up` makes the private network the model joins. The first build downloads the model (about 310 MB) and checks it against a fixed checksum.

```bash
docker network inspect --format '{{.Name}} internal={{.Internal}}' informed-news-embed informed-news-qa-embed
docker compose -f compose.embed.yaml up -d --build --wait
```

The first command must print both networks with `internal=true`. The second ends with the container `Healthy`. Nothing uses it yet.

**Switch on QA.** Add the line `EMBED_URL=http://embed:8080` to `/opt/informed-news/qa.env`, then [recreate without a build](#recreate-without-a-build). The QA log says `Embed worker on`. Wait until the status command below says `Nothing is waiting.`

**Switch on live, after 8:05 AM ET**, clear of the morning cards. Add the same line to `/opt/informed-news/.env`, then:

```bash
docker compose up -d --no-build --pull never
```

It catches up on older items at once, which takes minutes, not hours. While it does, watch the response times. This prints one line every 5 seconds for 5 minutes:

```bash
for i in $(seq 60); do
  curl -s -o /dev/null -w 'live %{http_code} %{time_total}s  ' http://127.0.0.1:3001/healthz
  curl -s -o /dev/null -w 'qa %{http_code} %{time_total}s\n' http://127.0.0.1:3002/healthz
  sleep 5
done
```

Open a few stories on live as well. If the site gets slower, switch the worker off.

**Check it.** The first command is live, the second QA:

```bash
docker exec -w /app informed-news-app-1 npm run vectors --prefix mvp/server -- status
docker exec -w /app informed-news-qa-app-1 npm run vectors --prefix mvp/server -- status
docker compose logs app | grep 'Embed worker'
docker compose -f compose.embed.yaml ps
```

`status` shows how many items have a vector, how many wait and the oldest one waiting. An item posted in the last minute or two may be waiting. An outage is one log line, `Embed worker: waiting (…)`, then `Embed worker: working again`. A text the model refuses is skipped for an hour and logged by its id.

**Search.** `docker compose logs app | grep 'Search by meaning'` shows when search could not use the model: one line, `word matches only (…)`, then `working again`. A few of these while the worker catches up are normal, since a search waits at most half a second. The words searched are never logged.

**Add a kind of item.** The kinds are listed in `mvp/server/src/embed/itemKinds.ts`. Add the new table there, and the worker and search both cover it, with no change to this table or the shell. Matching it to stories is a separate step ([below](#story-matching-news-534)).

**Switch it off.** Remove the `EMBED_URL` line and run the same `up`. The vectors stay. To stop only the model, run `docker compose -f compose.embed.yaml down`: posting and reading carry on, the search box finds updates by their words only, items wait, and they are caught up when it is back.

- `docker compose down` on a site while the model runs prints `Resource is still in use` for that site's embed network and leaves it there. That is fine. If a network was removed while the model was stopped, start the model with the command above plus `--force-recreate`, after the site is up.
- A site release does not touch the model. Rebuild it only when `embed/Dockerfile` or `compose.embed.yaml` changes, with the same start command.

## Story matching (NEWS-534)

It links a CFP or Breaking item that names no story to the shared, open story it is about, by comparing the vectors the [embed worker](#embed-worker-news-481) stored ([the rule](decisions/2026-12-27-matching-and-search-by-meaning.md)). It runs inside the app once a minute, needs no model of its own, and is off until `MATCH_KINDS` is set. Links are rows in `item_story_links`; the items never change.

**Read the links first.** Phil reads this list before a kind is switched on, on QA and on live. It changes nothing and names shared stories only. The first command is live, the second QA:

```bash
docker exec -w /app informed-news-app-1 npm run vectors --prefix mvp/server -- matches --days 30
docker exec -w /app informed-news-qa-app-1 npm run vectors --prefix mvp/server -- matches --days 30
```

Each link is two lines: the distance, date, id and title of the item, then the story, date and headline of the update it matched. Without `--days` it lists what switching on would link at once, which is items of the last 3 days. Older items are never linked. Once matching is on, the list includes the links already made and leaves out unlinked items. A kind that says `0 of 0 items` has not been tried, so leave it off.

**Switch on.** Add `MATCH_KINDS=cfp_item` (or `MATCH_KINDS=cfp_item,breaking`) to `/opt/informed-news/qa.env`, then [recreate without a build](#recreate-without-a-build). For live, add it to `/opt/informed-news/.env` and run:

```bash
docker compose up -d --no-build --pull never
docker compose logs app | grep 'Story matching'
```

The log says `Story matching on (cfp_item)`, then a line each time it links something. A name it can't match turns all matching off, and the log lists the names it takes.

**Remove a wrong link** on the story's page, signed in as the operator with your email: **Unlink**, then **Unlink for good**. The item is never matched again.

**Switch it off.** Take the kind out of `MATCH_KINDS` (or remove the line) and run the same `up`. No more links are made and the ones made stop showing. They show again if it is switched back on.

**Add a kind.** In `itemKinds.ts`, give the kind a `matchWithin` (0.2 is what CFP uses), read its list as above, then name it in `MATCH_KINDS`. The story page needs a panel for it: join `storyLinksSql` as `cfpStoryRead.ts` does.

## Postgres backups (NEWS-428)

Backups stay on the VPS for now, because that is free ([decision](decisions/2026-12-16-backups-on-the-vps-and-uptime-monitoring.md)). There are two copies:

- **A nightly dump on the VPS**, in `/var/backups/informed-news/`, made by `scripts/pg-dump.sh`. Use it for a database mistake (a bad delete, a bad migration) and for the [restore drill](#restore-drill).
- **Hostinger's free weekly VPS backup**, a whole-server image Hostinger keeps off the server ([below](#hostinger-weekly-backup)). Use it only when the VPS itself is lost or broken.

Neither copy has the nightly dumps off the server: if the VPS is lost, everything since the last weekly image is lost with it. Copying the dumps off the box, encrypted, is a follow-up before real readers arrive. These are Phil's steps; this document does not claim they have run or passed.

### What the script does

`scripts/pg-dump.sh DIRECTORY` dumps the live database `informed_news` with `pg_dump -Fc` (custom format, compressed; it restores with `pg_restore`) to `DIRECTORY/informed-news-YYYY-MM-DD.dump` (the UTC date). It writes to a `.partial` file first and refuses output that is not a custom-format dump, so a failed night leaves no file. It runs `docker compose` from the checkout it lives in, so it works from any directory. It never puts the database password on the command line; the Postgres container reads it from `postgres.env` ([Postgres env](#postgres-env)).

**Retention.** After a good dump it keeps the last 14 days of dumps plus every Sunday dump from the last 8 weeks, which is always 20 files once it has run for 8 weeks, and deletes older ones. It deletes only files named `informed-news-YYYY-MM-DD.dump`, plus `.partial` files a day old left by a run that was killed, and nothing on a night the dump fails. Older plain `.sql` dumps, if any, are never touched; delete them by hand once a `.dump` exists.

**Alerts.** With `PG_DUMP_HEALTHCHECK_URL` set (a line in the file named by `PG_DUMP_ENV_FILE`, which is read for that one key and never run as shell code), it pings Healthchecks.io: `/start` when it begins, the plain URL on success (with a one-line summary), `/<exit code>` on failure. Healthchecks.io also alerts when no ping arrives at all, which covers a cron that never ran. A failed ping never fails the backup. Each run prints one line, for example `dump ok: informed-news-2026-12-16.dump (4.1M); kept 20, removed 1; folder uses 80M`.

The script needs GNU `date`, `curl` and `docker` on the path (all on the VPS). Exit codes: 64 usage or a date it can't work out, 65 bad dump, 66 missing folder or unreadable env file, otherwise non-zero (usually the exit code of `docker compose exec`). The env file should hold the URL on one plain line.

Cron runs the script as root from the `deploy`-owned checkout, as root already runs that checkout's compose files, so anyone who can edit the checkout can run commands as root. Keep the checkout writable by `deploy` and root only.

### Set up (Phil, once)

1. **The folder.** `sudo install -d -m 700 -o root -g root /var/backups/informed-news`
2. **Healthchecks.io.** Sign up on the free Hobbyist plan (20 checks). Add a check named `informed-news pg_dump`: schedule **Cron** `15 7 * * *`, time zone **UTC**, grace time **2 hours**. Under Integrations, email is on by default; also add **ntfy** with server `https://ntfy.informedcrew.com` and topic `<ntfy-topic>`. If ntfy runs on this VPS it goes down with it, so email is the channel that still works then. Copy the check's ping URL (`https://hc-ping.com/<check-uuid>`).
3. **The env file.** Create the folder if it isn't there yet (`sudo install -d -m 700 -o root -g root /etc/informed-news`; the feeders use it too), then `/etc/informed-news/backup.env`, owner `root:root`, mode `600`, one line:

   ```bash
   PG_DUMP_HEALTHCHECK_URL=https://hc-ping.com/<check-uuid>
   ```

4. **A first run by hand**, which should print `dump ok: …` and turn the check green:

   ```bash
   sudo PG_DUMP_ENV_FILE=/etc/informed-news/backup.env /opt/informed-news/scripts/pg-dump.sh /var/backups/informed-news
   ```

5. **The cron.** One file, `/etc/cron.d/informed-news-backups`, owner `root`, mode `644`, ending with a newline. Cron runs in the server's zone; check it with `timedatectl`, and if it isn't UTC, convert 07:15 UTC (2:15 AM ET) and keep the Healthchecks schedule in the same zone.

   ```cron
   PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
   15 7 * * * root PG_DUMP_ENV_FILE=/etc/informed-news/backup.env /opt/informed-news/scripts/pg-dump.sh /var/backups/informed-news >> /var/log/informed-news-backups.log 2>&1
   ```

6. **A test alert.** Point the script at a folder that doesn't exist. It exits 66, the check goes down, and the email (and ntfy push) should arrive within a minute. Then run step 4 again to turn the check green.

   ```bash
   sudo PG_DUMP_ENV_FILE=/etc/informed-news/backup.env /opt/informed-news/scripts/pg-dump.sh /var/backups/no-such-folder; echo "exit $?"
   ```

### Checks

In a root shell (`sudo -i`), since the folder is root only:

```bash
ls -lh /var/backups/informed-news        # one .dump per day, newest today (UTC)
du -sh /var/backups/informed-news; df -h /
tail -n 5 /var/log/informed-news-backups.log
```

The Healthchecks.io check should show a success ping within the last day. Expect the folder to hold 20 dumps once it has run for 8 weeks; if `df -h /` shows the disk filling, say so before changing the retention.

### Hostinger weekly backup

Hostinger makes a free weekly backup of the whole VPS and keeps it off the server. To check that it is on: hPanel → VPS → Manage → Backups & Monitoring → Snapshots & Backups. The newest backup should be no more than 7 days old (Phil saw one dated Dec 16, 2026).

- **What it is:** an image of the whole server: the database volume, `/opt/informed-news/.env`, `/etc/informed-news/`, feeder state, Caddy, Tailscale and the dumps in `/var/backups/informed-news/` as they were that day. Hostinger does not encrypt it at rest (as Phil found on Dec 16, 2026).
- **Restoring it** replaces the whole server and takes about 30 minutes. Everything rolls back to that day, including any later dumps, posts and accounts.
- **When to use it:** only when the VPS is lost or can't be repaired. For a database mistake, restore a dump into a scratch database first ([restore drill](#restore-drill)) and copy back what was lost; a full restore of the live database from a dump is its own step, on Phil's call.

### Restore drill

Restore the newest dump into a scratch database, compare a few counts with live, then drop it. Live is not touched. Run it in a root shell (`sudo -i`), since the folder and the live env files are root only:

```bash
cd /opt/informed-news
latest=$(ls -1 /var/backups/informed-news/informed-news-*.dump | tail -n 1); echo "$latest"
docker compose exec -T postgres psql -U informed_news -d postgres -v ON_ERROR_STOP=1 \
  -c 'DROP DATABASE IF EXISTS informed_news_restore_drill' -c 'CREATE DATABASE informed_news_restore_drill'
docker compose exec -T postgres pg_restore -U informed_news --no-owner --no-acl --exit-on-error \
  -d informed_news_restore_drill < "$latest"; echo "pg_restore exit $?"
for db in informed_news informed_news_restore_drill; do
  docker compose exec -T postgres psql -U informed_news -d "$db" -Atc \
    "select current_database(), (select version from dashboard_schema_version), (select count(*) from stories), (select count(*) from story_entries), (select count(*) from users)"
done
docker compose exec -T postgres psql -U informed_news -d postgres -c 'DROP DATABASE informed_news_restore_drill'
```

It passes when `pg_restore` exits 0, the schema versions match, and each restored count is no more than live (live may have gained rows since the dump). Record the date and the dump's name in the drill log below.

**Drill log**

- Dec 27, 2026 (ET): `informed-news-2026-12-28.dump` (named by the UTC date), passed.

## Uptime monitoring (NEWS-428)

An outside service checks the public API and the shell every minute and emails Phil when either fails or a certificate is near expiry ([decision](decisions/2026-12-16-backups-on-the-vps-and-uptime-monitoring.md)). It runs outside Cloudflare, so it still alerts when Cloudflare is the thing that is down. These are Phil's steps; this document does not claim they have run or passed.

1. **`news-api` is DNS only.** In Cloudflare, informedcrew.com → DNS → the `news-api` record → Proxy status **DNS only** (grey cloud), as [Public API name](#public-api-name-news-422) says. Until then an outside check reaches Cloudflare, not Caddy, and the certificate it sees is Cloudflare's. Check:

   ```bash
   dig +short news-api.informedcrew.com                                   # the VPS's public IPv4, not a Cloudflare address
   curl -sSI https://news-api.informedcrew.com/healthz | grep -iE '^(server|via):'   # via: 1.1 Caddy, no "server: cloudflare"
   ```

2. **HetrixTools.** Sign up on the free plan (15 uptime monitors, 1-minute checks, certificate expiry included, commercial use allowed). Log in at least every 90 days, or the free account lapses. Add a contact list with Phil's email.
3. **Monitor: API.** Website monitor, `https://news-api.informedcrew.com/healthz`, keyword `"status":"ok"`, every 1 minute, from all locations, certificate expiry alert on, alerting the contact list. Caddy renews its certificate about 30 days before expiry, so an expiry warning means renewal has been failing for a while.
4. **Monitor: shell.** Website monitor, `https://news.informedcrew.com/`, expecting 200, every 1 minute, certificate expiry alert on (Cloudflare renews this one).
5. **A test alert.** Change the API monitor's keyword to `will-not-match`, wait for the down email, then put `"status":"ok"` back and wait for the up email.

The tailnet addresses, ingest and the feeders are not watched from outside; the Docker health check covers the app container.

## Public API name (NEWS-422)

The API also answers on a public name, `news-api.informedcrew.com`, so the shell on Cloudflare (NEWS-423, [Shell on Cloudflare](#shell-on-cloudflare-news-423)) can reach it without Tailscale. Ingest stays tailnet-only: Caddy refuses `/api/ingest*` on that name, and so does the app. Agents keep the Tailscale Serve URL and feeders keep `http://127.0.0.1:3001`. The app's publish stays `127.0.0.1:3001`. These are Phil's steps; this document does not claim they have run or passed.

### 1. DNS (Hostinger, or Cloudflare once the zone moves)

In the DNS zone for `informedcrew.com` (Hostinger's, or Cloudflare's after [the zone moves](#1-move-the-zone-to-cloudflare); there, set the record to **DNS only**, the grey cloud), add an **A** record: name `news-api`, value the VPS's public IPv4, TTL 300. Do not add an **AAAA** record unless you also add the VPS's public IPv6 to Caddy's `default_bind` below (the Caddyfile binds the IPv4 only, so an AAAA record alone would point at nothing). Check from a laptop:

```bash
dig +short news-api.informedcrew.com   # the VPS's public IPv4
```

### 2. Caddy on the host, ports 80 and 443

Caddy runs on the host as the Debian/Ubuntu package (not in Compose), so the app stays on loopback. Install it from Caddy's apt repository (`caddyserver.com/docs/install`), then open the two ports:

```bash
sudo ufw allow 80/tcp && sudo ufw allow 443/tcp   # or the VPS provider's firewall
```

**Tailscale Serve already listens on 443 on the Tailscale address.** Bind Caddy to the public IPv4 only, so the two never fight over 443. Write `/etc/caddy/Caddyfile` (placeholders in angle brackets):

```caddyfile
{
	email <phil's email for Let's Encrypt>
	default_bind <VPS public IPv4>
}

news-api.informedcrew.com {
	# Ingest is tailnet-only (NEWS-422). The app refuses it too.
	@ingest path_regexp ingest (?i)^/api/ingest
	respond @ingest 404

	reverse_proxy 127.0.0.1:3001 {
		# A server-sent events stream (/api/stream) is passed through as written.
		flush_interval -1
	}
}
```

Keep this the only site block for the app's API (the check hostname in [If the guard times out](#if-the-guard-times-out) serves only `/healthz`): with no catch-all, a request for any other host on the public IP never reaches the app. Caddy gets the certificate from Let's Encrypt on first start and renews it. It sends the original `Host` and sets `X-Forwarded-For`, `X-Forwarded-Proto` and `X-Forwarded-Host` itself. Caddy's own security headers are not needed: the app sets them.

```bash
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
tailscale serve status   # unchanged: live on 443, QA on 8443, tailnet only
```

### 3. App env (live)

In `/opt/informed-news/.env`:

- `PUBLIC_API_HOST=news-api.informedcrew.com` (host only). On that host ingest answers 404, and HSTS (one year) is sent.
- `CORS_ORIGINS=https://news.informedcrew.com` (only the shell's origin; set it when NEWS-423 lands, it is harmless before).

Recreate the live container so it reads them ([Start, logs, stop](#start-logs-stop)). The QA instance needs neither.

### 4. Checks with curl

From a laptop **off** the tailnet unless noted. Placeholders in angle brackets.

```bash
# TLS, health and headers: 200, strict-transport-security, nosniff, no x-powered-by
curl -sSI https://news-api.informedcrew.com/healthz

# Ingest refused by Caddy (404), any case, any path under it
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://news-api.informedcrew.com/api/ingest
curl -s -o /dev/null -w '%{http_code}\n' https://news-api.informedcrew.com/API/Ingest/agents

# CORS: the shell origin gets allow-origin and allow-credentials; another origin gets neither
curl -sSi -X OPTIONS https://news-api.informedcrew.com/api/me \
  -H 'Origin: https://news.informedcrew.com' -H 'Access-Control-Request-Method: GET' | grep -i '^access-control'
curl -sSi -X OPTIONS https://news-api.informedcrew.com/api/me \
  -H 'Origin: https://evil.example' -H 'Access-Control-Request-Method: GET' | grep -ci '^access-control-allow-origin'   # 0

# Signed out: 401
curl -s -o /dev/null -w '%{http_code}\n' https://news-api.informedcrew.com/api/me
```

On the VPS:

```bash
# The app refuses ingest on the public name even without Caddy (404)
curl -s -o /dev/null -w '%{http_code}\n' -H 'Host: news-api.informedcrew.com' 'http://127.0.0.1:3001/api/ingest/story?limit=1'
# Ingest still works on localhost and over Tailscale (an agent token: 200)
curl -s -o /dev/null -w '%{http_code}\n' -H "Authorization: Bearer <agent token>" 'http://127.0.0.1:3001/api/ingest/story?limit=1'
# The app port is still loopback only
ss -ltnp | grep 3001
```

From a tailnet device, the same agent-token request to `https://srv2083376.tail564951.ts.net/api/ingest/story?limit=1` answers 200, and the Brief still opens there.

**Session cookie.** Sign in at the public name with your own account (`read -s PW` keeps the password out of history), then check the `Set-Cookie` line has `Secure`, `HttpOnly` and `SameSite=Lax` and no `Domain`:

```bash
read -rs PW; curl -sSi https://news-api.informedcrew.com/api/login -H 'Content-Type: application/json' \
  --data "{\"email\":\"<your email>\",\"password\":\"$PW\"}" | grep -i '^set-cookie'; unset PW
```

**Sign-in limit** (optional; it holds your IP on the public name for 15 minutes): 11 wrong tries for a made-up email answer 401 ten times, then 429 with a `Retry-After` header. Signing in over Tailscale is not affected.

### Sign-in limits

Only failed sign-ins count: 10 per IP (an IPv6 client by its /64) and 20 per account in 15 minutes from the first failure, answering 429 with `Retry-After`. Account counts for the public name and for other hosts are kept apart, so you can always sign in over Tailscale. The counters are in memory, so restarting the container clears them.

### Still before the public name is shared

The nightly dump, the restore drill and both uptime monitors set up and checked ([Postgres backups](#postgres-backups-news-428), [Uptime monitoring](#uptime-monitoring-news-428)); an off-box copy of the dumps before real readers arrive (a follow-up to NEWS-428); and a fresh look at Cloudflare's terms before charging anyone (see [Shell on Cloudflare](#shell-on-cloudflare-news-423)).

## Shell on Cloudflare (NEWS-423)

The shell also runs on Cloudflare at `https://news.informedcrew.com`: plain files served by a Worker with Workers Static Assets and **no Worker script**, built with the API's public name fixed in ([decision](decisions/2026-12-15-shell-on-cloudflare-not-vercel.md)). The browser calls `https://news-api.informedcrew.com` directly with the session cookie; nothing on Cloudflare sits in the API path. The VPS keeps serving the shell over Tailscale, unchanged, so the cutover can be undone at any step. Do [Public API name](#public-api-name-news-422) first. These are Phil's steps, done by hand or through the Cloudflare plugin only on his yes; this document does not claim they have run or passed.

**Free plan, checked Dec 15, 2026:** requests to static assets are free and unlimited ([billing](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/)); up to 20,000 files per version and 25 MiB per file ([limits](https://developers.cloudflare.com/workers/platform/limits/)); the 100,000 Worker requests a day do not apply, since there is no script. The [Self-Serve agreement](https://www.cloudflare.com/terms/) has no non-commercial clause; a new version takes effect Jan 15, 2027, so read it again before charging anyone.

### 1. Move the zone to Cloudflare

A Workers custom domain needs the zone on Cloudflare; a CNAME at Hostinger (a partial setup) needs a Business plan. The domain stays registered at Hostinger; only its nameservers change.

1. In hPanel (Domains → `informedcrew.com` → DNS / Nameservers), copy every record: MX, SPF (`v=spf1 …`), DKIM (`…._domainkey`), DMARC (`_dmarc`), any autodiscover or autoconfig CNAMEs, the apex and `www`, `news-api`, and any verification TXT records.
2. Turn **DNSSEC off** at Hostinger if it is on (otherwise the domain stops resolving when the nameservers change).
3. At dash.cloudflare.com, **Add a domain** → `informedcrew.com` → **Free** plan. Check the imported records against step 1 and add what is missing (DKIM and `_dmarc` are often missed).
4. Set every record to **DNS only** (grey cloud) for now. `news-api` stays DNS only: Caddy keeps its own Let's Encrypt certificate, live push stays direct, and the sign-in limit sees real client IPs. **Do not add a `news` record**; the custom domain in step 4 creates it.
5. In hPanel → Nameservers → **Use custom nameservers**, enter the two `….ns.cloudflare.com` names Cloudflare shows.
6. Wait for **Active** on the Cloudflare overview (minutes, up to 24 hours), then:

```bash
dig +short NS informedcrew.com          # the two Cloudflare nameservers
dig +short MX informedcrew.com          # as in step 1
dig +short news-api.informedcrew.com    # the VPS's public IPv4
```

Send a test email to an address at the domain. Optionally turn DNSSEC on in Cloudflare (DNS → Settings) and paste its DS record into hPanel. **Undo:** set hPanel's nameservers back to Hostinger's; its records are still there.

### 2. Let the shell's origin call the API

In `/opt/informed-news/.env` on the VPS:

```bash
CORS_ORIGINS=https://news.informedcrew.com
```

Recreate the live container so it reads it ([Start, logs, stop](#start-logs-stop)). Only that origin; never a wildcard, `workers.dev` or a preview address. Do this before the first deploy: the deploy puts the shell on its address at once, and without this every API call from it fails. It is harmless before the shell exists.

### 3. Build and deploy the Worker

On Phil's machine, from a fresh `main` (Bun 1.4.3 and Node 22):

```bash
cd apps/web
bun install --frozen-lockfile
bunx wrangler@4.173.1 login          # once; opens the browser
bun run deploy:cloudflare            # builds build-static/ against news-api, then wrangler deploy
```

`deploy:cloudflare` always rebuilds, so the deploy never ships a build made for another API address; a static build without `PUBLIC_API_BASE` stops with an error. The build also writes `build-static/_headers` (from `apps/web/cloudflare/_headers`): the VPS shell's security headers (no framing, `nosniff`, the referrer policy) plus HSTS, and a one-year cache for the hashed files under `/shell/_app/immutable/`. Since NEWS-430 the static build's `index.html` also carries a Content-Security-Policy meta tag (`shellCsp()` in `apps/web/apiBase.js`): scripts only from the shell itself (plus the hash of its start script), calls only to the shell and `PUBLIC_API_BASE`, images from any https site, fonts and styles from the shell. A new outside origin the shell must call (Supabase in NEWS-424, say) goes into `shellCsp()` first. Keep Rocket Loader, Web Analytics auto-injection and Zaraz **off** for `news.informedcrew.com` (Speed and Analytics settings of the zone): the policy would block the scripts they inject. The Worker is `informed-news-shell` (`apps/web/wrangler.jsonc`): assets only, `index.html` for any address that is not a file, no `workers.dev` address and no preview URLs. To try the build locally first: `bun run build:cloudflare && bunx wrangler@4.173.1 dev`, then open `http://localhost:8787/shell/topics` (a deep link loads the shell; its API calls go to the public name).

### 4. The custom domain

Wrangler attaches `news.informedcrew.com` on the first deploy (the `routes` entry with `custom_domain: true`), once the zone is Active. Cloudflare creates the DNS record and the certificate. Check it in the dashboard: Workers & Pages → `informed-news-shell` → Settings → Domains & Routes. If the deploy said the zone was not found, finish step 1 and deploy again.

### 5. Checks

From a laptop **off** the tailnet:

```bash
# Any address loads the shell (200, text/html), and a real file is served as itself
curl -s -o /dev/null -w '%{http_code} %{content_type}\n' https://news.informedcrew.com/shell/topics/anything
curl -s -o /dev/null -w '%{http_code} %{content_type}\n' https://news.informedcrew.com/shell/_app/version.json
# The page loads the shell's scripts
curl -s https://news.informedcrew.com/ | grep -c 'shell/_app'          # 1 or more
# Security headers from _headers: x-frame-options DENY, frame-ancestors 'none', nosniff,
# referrer-policy and strict-transport-security
curl -sSI https://news.informedcrew.com/shell | grep -iE '^(x-frame-options|content-security-policy|x-content-type-options|referrer-policy|strict-transport-security)'
# The page's Content-Security-Policy names the API (NEWS-430)
curl -s https://news.informedcrew.com/ | grep -o 'connect-src [^;]*'      # 'self' https://news-api.informedcrew.com
# The API allows the shell's origin with credentials
curl -sSi -X OPTIONS https://news-api.informedcrew.com/api/me \
  -H 'Origin: https://news.informedcrew.com' -H 'Access-Control-Request-Method: GET' | grep -i '^access-control'
```

In a browser at `https://news.informedcrew.com`: sign in; Home shows your dashboard and the header chip says LIVE; open a story, then reload it (a deep link); open `/brief` (lands on All topics). In the browser's network panel, every `/api` call goes to `news-api.informedcrew.com`, and the console shows no "Content Security Policy" errors; if it does, `bunx wrangler@4.173.1 rollback` and report them. The Tailscale address still works the same. Also in Safari (iPhone or Mac): open a story with new entries, scroll to the end, close the tab, then open the story again; the entries are no longer NEW. Read places are saved as the page closes, and across origins that save needs a CORS check first, which older Safari versions could drop.

### Deploying the shell (NEWS-435)

**The shell follows live.** A release no longer deploys the shell ([decision](decisions/2026-12-17-the-shell-follows-live.md)). The order for every release is **QA → live → shell**: QA passes on the VPS, live is promoted ([Live promotion](#live-promotion)) and checked, and only then is the shell deployed with the same tag. `.github/workflows/deploy-shell.yml` runs by hand only (`workflow_dispatch`, from `main`), normally by Grok Bot.

**No approval step.** For releases after v0.149.0, QA starts on Claude's ping, and live and then the shell follow if every check passes ([decision](decisions/2026-12-29-qa-on-the-ping-live-and-shell-on-green.md)). A failed check at any stage stops the release there and is reported to Phil. The job still runs in the `shell-production` environment, which limits it to `main` but no longer has a required reviewer, so the live-version guard below is what keeps the shell from getting ahead of live. The QA build ([Project, volume, and port](#project-volume-and-port)) and the live promotion by retag ([Live promotion](#live-promotion)) run on the VPS, not from GitHub. Steps marked in this runbook as needing Phil's approval, such as a database move or an env change, still need it. ([CLAUDE.md](../CLAUDE.md#originator-and-gates-pilot))

**Known pilot limitation.** Grok's GitHub connector acts as `philga7`. Until Grok has its own GitHub account, Gate 1 (merge and closure) holds by Grok Bot's rules and the automatic review, not by GitHub permissions. The same applies to **Label PR originator**: a Grok PR shows `philga7` as its author, so the labeller can tell it's Grok's only from the `grok/` branch prefix (or a `builder-grok` label Grok adds itself). Without them it is labelled `phil`. Phil decides whether to move Grok to a dedicated machine account before the pilot goes to other repos.

The workflow:

1. Checks the tag is `vX.Y.Z` and that the repo variable `PUBLIC_API_BASE` is an https origin.
2. **The guard:** reads the live version from `LIVE_VERSION_URL` when that variable is set ([If the guard times out](#if-the-guard-times-out)), else `<PUBLIC_API_BASE>/healthz`, and refuses unless its `version` is the tag: `live API is at vA, not vB: promote live first`. A failed read refuses too, and so does a live API older than v0.106.0, whose `/healthz` has no version.
3. Checks out the tag and builds `build-static/` with `bun run --cwd apps/web build:static`, using `PUBLIC_API_BASE` (the guard checks it is the live API; with `LIVE_VERSION_URL` set, it only warns when the runner can't connect to it) (kept 30 days as the run's `shell-static-vX.Y.Z` artifact).
4. Runs the pinned Wrangler `deploy`, tagged with the release. The build is host-neutral; only this step is Cloudflare's.

**Run it** after live shows the new version (`curl -s https://news-api.informedcrew.com/healthz` gives `{"status":"ok","version":"X.Y.Z"}`):

```bash
gh workflow run deploy-shell.yml -R philga7/informed-news -f tag=vX.Y.Z      # Grok Bot, or Phil
gh run list -R philga7/informed-news --workflow deploy-shell.yml --limit 1    # then: gh run watch <id>
```

Or Actions → **Deploy shell** → Run workflow, with the tag. The run starts right away. Then run the [step 5 checks](#5-checks).

**Roll back:** run it with an older tag (`v0.102.0` or later; older tags have no Cloudflare build) and **rollback** ticked (`-f rollback=true`). Rollback skips the guard, since an older shell on a newer API is the normal rollback case; the run's summary and a warning say the guard was skipped. It still refuses a tag newer than the version live reports, so rollback can't get ahead of QA. It also refuses when `/healthz` can't be read or isn't JSON, since the shell would be built against that address; then fix `PUBLIC_API_BASE` or the API, or use `bunx wrangler@4.173.1 rollback`. The rollback holds until the next deploy. `bunx wrangler@4.173.1 rollback` from `apps/web` also still works. One deploy runs at a time and is never cancelled; one more run can wait behind it, and a later run replaces the waiting one.

**Check a deploy:** the run's summary says the guard passed (or was skipped for a rollback), and its last step prints the Worker version. In the Cloudflare dashboard, Workers & Pages → `informed-news-shell` → Deployments shows it tagged with the release; `https://news.informedcrew.com/shell/_app/version.json` changes with each build.

Setup, once (Phil's ops):

1. **A Cloudflare API token:** dash.cloudflare.com → My Profile → API Tokens → Create Token → the **Edit Cloudflare Workers** template. Limit **Account Resources** to your account and **Zone Resources** to `informedcrew.com`. Copy the token (it is shown once).
2. **GitHub:** repo Settings → Secrets and variables → Actions:
   - Secrets: `CLOUDFLARE_API_TOKEN` with the token.
   - Variables: `CLOUDFLARE_ACCOUNT_ID` (the Account ID on the right of any zone's Overview page), and `PUBLIC_API_BASE` = `https://news-api.informedcrew.com` (no trailing slash). The guard and the build both read it, so they can't point at different APIs. A run without it stops at its first check.
3. **The `shell-production` environment:** Settings → Environments → `shell-production`. Keep **Deployment branches and tags** at **Selected branches and tags** with branch `main` only. Leave **Required reviewers** off, so a run does not wait for an approval. The guard still refuses a tag live doesn't run.
4. **Grok Bot's token:** github.com → Settings → Developer settings → Personal access tokens → **Fine-grained tokens** → Generate. Resource owner `philga7`, **Only select repositories** → `philga7/informed-news`, Repository permissions **Actions: Read and write** (Metadata: Read-only is added for you), nothing else, with an expiry (90 days, say). Put it on Grok Bot's machine only, for example `GH_TOKEN` in its environment for `gh`; never in the repo or a chat. Check it from that machine: `gh workflow list -R philga7/informed-news` lists Deploy shell. A token with only Actions write can start, re-run and cancel workflow runs, delete runs and artifacts, and enable or disable workflows; it cannot change code, secrets or settings. It can start Deploy shell, but the workflow still refuses a tag newer than live.

Without the Cloudflare token a run builds the shell and says it deployed nothing. **To stop deploys:** Actions → Deploy shell → ⋯ → Disable workflow, or revoke Grok Bot's token. `bun run deploy:cloudflare` by hand skips the guard, since it builds on your machine against the fixed `news-api` address; use the workflow instead.

### If the guard times out

**What happened (NEWS-472):** some GitHub-hosted runners (Azure addresses) can't reach the VPS on 443. Their packets are dropped upstream, in Hostinger's network, not by anything on the VPS:
- UFW, iptables, fail2ban and Caddy were checked on Dec 18 and filter nothing on 443;
- Hostinger has no firewall rule;
- readers, HetrixTools and other runners connect fine.

The guard then fails with `Could not read …/healthz … (this runner could not connect; re-running is safe; RUNBOOK "If the guard times out")` and deploys nothing.

**Right away:** re-run the failed job (Actions → the run → Re-run failed jobs). A re-run usually lands on another runner that gets through. It deploys nothing unless live already runs the tag.

**For good:** set the repo variable `LIVE_VERSION_URL` to a check hostname that Cloudflare proxies, so the runner reaches Cloudflare and Cloudflare reaches the VPS. news-api itself stays DNS-only, so HetrixTools' certificate check and the live stream are unchanged. Phil's ops, once:

1. **Cloudflare DNS:** add an `A` record, `news-api-version` → `177.7.51.143`, **Proxied** (orange cloud). Check that SSL/TLS → Overview is **Full (strict)** for the zone: Flexible would send plain HTTP to Caddy and loop on its redirect. news.informedcrew.com is a Worker, so the setting doesn't affect it.
2. **Caddy on the VPS:** add this second site block to `/etc/caddy/Caddyfile`, below the `news-api` block, then `sudo systemctl reload caddy`. It serves only the live app's `/healthz` and answers 404 to everything else. Caddy gets its certificate through the proxy on port 80, which UFW already allows.

   ```caddyfile
   news-api-version.informedcrew.com {
   	@health path /healthz
   	handle @health {
   		reverse_proxy 127.0.0.1:3001
   	}
   	respond 404
   }
   ```

3. **Check it from outside:** `curl -s https://news-api-version.informedcrew.com/healthz` gives the same `{"status":"ok","version":"X.Y.Z"}` as news-api, with a `cf-ray` header (`curl -sI`). `curl -s -o /dev/null -w '%{http_code}' https://news-api-version.informedcrew.com/api/me` gives `404`.
4. **GitHub:** repo Settings → Secrets and variables → Actions → Variables: `LIVE_VERSION_URL` = `https://news-api-version.informedcrew.com/healthz`.

With `LIVE_VERSION_URL` set, the guard (and the rollback check) read the live version there. Because the build still calls `PUBLIC_API_BASE`, the guard then checks that `PUBLIC_API_BASE/healthz` answers the same version, and refuses if it answers a different one or isn't the API. If the runner can't connect to `PUBLIC_API_BASE` (a timeout or refused connection), the run warns and goes on. Any other failure refuses, such as a host that doesn't exist, an HTTP error or a bad certificate. A rollback through `LIVE_VERSION_URL` also refuses an answer with no version. Unset `LIVE_VERSION_URL` to go back to reading `PUBLIC_API_BASE/healthz`.

Cloudflare settings to check for the check hostname:
- **The certificate.** Behind the proxy, Caddy can only use the HTTP challenge on port 80. If the zone has **Always Use HTTPS** or an HTTPS redirect rule covering this hostname, the challenge fails and Cloudflare shows 526. Exempt the hostname, or put a Cloudflare Origin CA certificate in the Caddy block with `tls /etc/caddy/origin.pem /etc/caddy/origin-key.pem`.
- **No bot challenge.** Bot Fight Mode or a WAF rule that challenges cloud addresses would block GitHub's runners on this hostname too. A challenge or 403 shows as a plain `Could not read` with no hint. So do Cloudflare's 522 and 524, which mean it can't reach the VPS.
- **No caching.** Make sure no Cache Everything rule covers `/healthz`. A cached older version fails safe in the guard, but could let a rollback through that it should refuse.

### Cutover and rollback

Tell readers the new address only after step 5 passes. Nothing on the VPS changes for the cutover: the Tailscale address keeps serving the same shell and data.

- **Take the public shell off:** remove the custom domain (Workers & Pages → `informed-news-shell` → Settings → Domains & Routes), or delete the Worker with `bunx wrangler@4.173.1 delete`. Readers go back to the Tailscale address.
- **Stop cross-origin calls too:** set `CORS_ORIGINS=` (empty) in `/opt/informed-news/.env` and recreate live.
- **A bad deploy:** `bunx wrangler@4.173.1 rollback` returns the Worker to its previous version.
- **The zone:** stays on Cloudflare; moving it back is step 1's undo.

Retiring the VPS-served shell (`WEB_BUILD_DIR`, the shell handler and the adapter-node build) is a follow-up once the cutover holds, not part of NEWS-423.

### Cross-origin e2e (local)

`npm run test:e2e:cross-origin` builds the static shell against a localhost API and runs `e2e/cross-origin` with the shell and the API on two ports (sign-in, Home, live push, a story page, deep links). It needs a **scratch** Postgres (the database name is the live one, `informed_news`; never a real one, a laptop copy or an SSH tunnel to the VPS): set `E2E_POSTGRES_SCRATCH=yes` to confirm that, `E2E_POSTGRES_PASSWORD`, and `E2E_POSTGRES_HOST` (localhost or 127.0.0.1 only), `E2E_POSTGRES_PORT` and `E2E_POSTGRES_USER` if not the defaults. `E2E_CHROME_PATH` points Playwright at a local Chrome if needed. Each run adds its own account, agent and story.

## Removed SSH key (NEWS-421)

The files `informed_news` and `informed_news.pub` were tracked in this repo and have been removed. Treat the old key as exposed: **rotate it.** Remove its public half from every `authorized_keys` that trusts it (the VPS, and anywhere else it was added), then mint a new key and keep it off the repo. The old key stays in git history until history is rewritten, which is Phil's call; rotation is what makes it safe either way. `npm run test:repo` now fails if any tracked file holds a private key.

## Out of scope

Key rotation (the removed SSH key's rotation is Phil's, see "Removed SSH key" above). Standing up the QA instance on the VPS is a separate operator step. Applying this Postgres env layout on the VPS needs Phil's approval. Do not delete the server `.env`. The repo change does not SSH to the host or create the QA instance.
