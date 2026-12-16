#!/bin/sh
# Nightly dump of the live Postgres database (NEWS-224, NEWS-428).
#
#   scripts/pg-dump.sh DIRECTORY
#
# Writes DIRECTORY/informed-news-YYYY-MM-DD.dump (pg_dump custom format, which
# is compressed and restores with pg_restore), then keeps the last 14 days of
# dumps plus every Sunday dump from the last 8 weeks and deletes older ones.
# Only files named informed-news-YYYY-MM-DD.dump are ever deleted, and nothing
# is deleted when the night's dump failed.
#
# When PG_DUMP_HEALTHCHECK_URL is set (in the environment, or as a line in the
# file named by PG_DUMP_ENV_FILE), it pings that URL with /start, then with no
# suffix on success or /<exit code> on failure. A failed ping never fails the
# backup. Runs docker compose from the checkout this script lives in. Needs GNU
# date. PG_DUMP_TEST_DATE (YYYY-MM-DD) stands in for today's UTC date in tests
# only. See docs/RUNBOOK.md "Postgres backups".
set -eu
# An exported CDPATH would make cd print paths into the captured values below.
unset CDPATH

hc_url=${PG_DUMP_HEALTHCHECK_URL:-}
if [ -n "${PG_DUMP_ENV_FILE:-}" ]; then
  if [ ! -r "$PG_DUMP_ENV_FILE" ]; then
    echo "env file is not readable: $PG_DUMP_ENV_FILE" >&2
    exit 66
  fi
  # Read the one key; the file is never run as shell code.
  line=$(tr -d '\r' < "$PG_DUMP_ENV_FILE" | sed -n 's/^PG_DUMP_HEALTHCHECK_URL=//p' | tail -n 1 | sed 's/[[:space:]]*$//')
  line=${line#\"}
  line=${line%\"}
  line=${line#\'}
  line=${line%\'}
  if [ -n "$line" ]; then
    hc_url=$line
  fi
fi
hc_url=${hc_url%/}

ping() {
  [ -n "$hc_url" ] || return 0
  curl -fsS -m 10 --retry 3 -o /dev/null --data-raw "$2" "$hc_url$1" >/dev/null 2>&1 ||
    echo "healthcheck ping failed: ${1:-success}" >&2
}

tmp=
on_exit() {
  code=$?
  if [ -n "$tmp" ]; then
    rm -f "$tmp"
  fi
  if [ "$code" -ne 0 ]; then
    ping "/$code" "pg-dump.sh failed with exit $code on $(hostname)"
  fi
}
trap on_exit EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

ping /start "pg-dump.sh started"

if [ "$#" -ne 1 ] || [ -z "$1" ]; then
  echo "usage: scripts/pg-dump.sh DIRECTORY" >&2
  exit 64
fi

if [ ! -d "$1" ]; then
  echo "backup directory does not exist" >&2
  exit 66
fi
dest=$(cd "$1" && pwd)

today=${PG_DUMP_TEST_DATE:-$(date -u +%Y-%m-%d)}
# Work out the retention window before dumping, so a bad date stops the run
# before anything is written or deleted. Dates compare as YYYYMMDD numbers.
case $today in
  [0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]) ;;
  *) today=bad ;;
esac
if ! today_n=$(date -u -d "$today" +%Y%m%d 2>/dev/null) ||
  ! daily_from=$(date -u -d "$today -13 days" +%Y%m%d 2>/dev/null) ||
  ! weekly_from=$(date -u -d "$today -55 days" +%Y%m%d 2>/dev/null) ||
  [ -z "$today_n" ] || [ -z "$daily_from" ] || [ -z "$weekly_from" ]; then
  echo "cannot work out dates (needs GNU date and a valid YYYY-MM-DD)" >&2
  exit 64
fi

# docker compose finds the live project and its .env in the checkout.
cd "$(dirname "$0")/.."

out="$dest/informed-news-${today}.dump"
tmp=$(mktemp "$dest/informed-news-${today}.dump.partial.XXXXXX")
docker compose exec -T postgres pg_dump -U informed_news -Fc --no-owner --no-acl informed_news > "$tmp"
if [ "$(head -c 5 "$tmp")" != PGDMP ]; then
  echo "dump is not a pg_dump custom-format file" >&2
  exit 65
fi
mv "$tmp" "$out"
tmp=

# A dump cut off by a kill or reboot skips the EXIT trap; clear any a day old.
find "$dest" -maxdepth 1 -type f -name 'informed-news-*.dump.partial.*' -mmin +1440 -exec rm -f {} +

# Retention: 14 daily, plus Sundays for 8 weeks.
kept=0
removed=0
for f in "$dest"/informed-news-[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9].dump; do
  [ -f "$f" ] || continue
  day=${f##*/informed-news-}
  day=${day%.dump}
  if ! weekday=$(date -u -d "$day" +%u 2>/dev/null) || ! n=$(date -u -d "$day" +%Y%m%d 2>/dev/null); then
    continue
  fi
  if [ "$n" -ge "$daily_from" ] || { [ "$weekday" = 7 ] && [ "$n" -ge "$weekly_from" ]; }; then
    kept=$((kept + 1))
  else
    rm -f "$f"
    removed=$((removed + 1))
  fi
done

summary="dump ok: ${out##*/} ($(du -h "$out" | cut -f1)); kept $kept, removed $removed; folder uses $(du -sh "$dest" | cut -f1)"
echo "$summary"
ping "" "$summary"
