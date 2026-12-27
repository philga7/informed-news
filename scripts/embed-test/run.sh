#!/usr/bin/env bash
# NEWS-479: EmbeddingGemma 2 speed and quality test on the VPS. Run as root, from any directory:
#
#   bash scripts/embed-test/run.sh
#
# Everything it downloads or writes goes in one folder (WORK below). It reads the live database
# once (shared stories only) and changes nothing on the site. It takes up to about 2 hours 15
# minutes, refuses to start from 2:45 to 8:05 AM ET, and stops its model server when it ends.
set -euo pipefail

WORK=${WORK:-/root/embed-test-news-479}
PORT=${PORT:-8479}
PG_CONTAINER=${PG_CONTAINER:-informed-news-postgres-1}
MAX_MINUTES=${MAX_MINUTES:-60}
BASELINE_SECONDS=${BASELINE_SECONDS:-180}
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)

# Pinned versions. llama.cpp b13368 is the build of release v1.2.0 (Dec 16, 2026).
LLAMA_URL=https://github.com/ggml-org/llama.cpp/releases/download/b13368/llama-b13368-bin-ubuntu-x64.tar.gz
LLAMA_SHA=20bc773e5520fd593df1cd7f51d9845f4b7e565296fbda940db739727358ba83
UV_URL=https://github.com/astral-sh/uv/releases/download/0.14.0/uv-x86_64-unknown-linux-gnu.tar.gz
UV_SHA=5ef099434875a9c9178db4c6d058b829f9b0619aaf9258ee38dec848acc216b9
MODEL_URL=https://huggingface.co/ggml-org/embeddinggemma-2-GGUF/resolve/6ea3e3a309d12a4779cfda98b8c19800d2d5da71/embeddinggemma-2-Q8_0.gguf
MODEL_SHA=2188ac1deca4b77dffefd603c2776a9d76d9d74ec01841392982ebb840b09135

die() { echo "STOP: $*" >&2; exit 1; }

# 2:45 AM plus the longest run (about 2 h 15 min) ends by 5:00, before the first morning card
# (Weather, 5:05 AM EST). The BLUF, the last one, is done by 7:59.
now=$((10#$(TZ=America/New_York date +%H) * 60 + 10#$(TZ=America/New_York date +%M)))
if [ "$now" -ge 165 ] && [ "$now" -lt 485 ]; then
  die "it is $(TZ=America/New_York date '+%-I:%M %p') ET. Start after 8:05 AM or before 2:45 AM ET, clear of the morning cards."
fi
[ "$(uname -sm)" = "Linux x86_64" ] || die "this needs 64-bit x86 Linux, found $(uname -sm)"
for c in curl docker tar sha256sum; do command -v "$c" >/dev/null || die "$c is missing"; done
free_mb=$(awk '/^MemAvailable:/ {print int($2 / 1024)}' /proc/meminfo)
[ "$free_mb" -ge 2500 ] || die "only $free_mb MB of memory is free; the test wants 2500"
mkdir -p "$WORK"
chmod 700 "$WORK"
[ "$(df -Pm "$WORK" | awk 'NR==2 {print $4}')" -ge 2000 ] || die "less than 2 GB of disk is free"
if curl -s -o /dev/null --max-time 2 "http://127.0.0.1:$PORT/"; then die "port $PORT is in use; set PORT to a free one"; fi

fetch() { # url, sha256, file
  if [ ! -f "$3" ] || ! echo "$2  $3" | sha256sum -c --status; then
    echo "Downloading ${1##*/} ..."
    curl -fsSL --retry 3 -o "$3" "$1"
  fi
  echo "$2  $3" | sha256sum -c --status || die "${3##*/} is not the file this test was written for"
}
fetch "$LLAMA_URL" "$LLAMA_SHA" "$WORK/llama.tar.gz"
fetch "$UV_URL" "$UV_SHA" "$WORK/uv.tar.gz"
fetch "$MODEL_URL" "$MODEL_SHA" "$WORK/model.gguf"
mkdir -p "$WORK/llama" "$WORK/uv"
tar -xzf "$WORK/llama.tar.gz" -C "$WORK/llama" --strip-components=1
tar -xzf "$WORK/uv.tar.gz" -C "$WORK/uv" --strip-components=1
export UV_CACHE_DIR=$WORK/uv-cache UV_PYTHON_INSTALL_DIR=$WORK/python

echo "Reading the sample from the live database (read only) ..."
psql=(docker exec -i -e "PGOPTIONS=-c default_transaction_read_only=on" "$PG_CONTAINER" psql -U informed_news -d informed_news -X)
"${psql[@]}" -qAt -v ON_ERROR_STOP=1 < "$here/export.sql" > "$WORK/sample.jsonl"
echo "  $(wc -l < "$WORK/sample.jsonl") items"

server=
stop_server() {
  if [ -n "$server" ]; then
    kill "$server" 2>/dev/null || true
    wait "$server" 2>/dev/null || true
    server=
  fi
}
trap stop_server EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

run() { # label, threads, document prompt
  # If memory ever runs out, the kernel ends this server first, not Postgres or the site.
  (
    echo 1000 > /proc/self/oom_score_adj
    exec nice -n 19 "$WORK/llama/llama-server" -m "$WORK/model.gguf" --embeddings --pooling mean \
      -t "$2" -tb "$2" --parallel 1 -c 8192 -b 8192 -ub 8192 --cache-ram 0 --no-webui --offline \
      --host 127.0.0.1 --port "$PORT"
  ) > "$WORK/server-$1.log" 2>&1 &
  server=$!
  for _ in $(seq 60); do
    curl -fs -o /dev/null "http://127.0.0.1:$PORT/health" && break
    kill -0 "$server" 2>/dev/null || die "llama-server did not start; see $WORK/server-$1.log"
    sleep 1
  done
  curl -fs -o /dev/null "http://127.0.0.1:$PORT/health" || die "llama-server was not ready in 60 s; see $WORK/server-$1.log"
  "$WORK/uv/uv" run --no-project --script "$here/bench.py" --label "$1" --doc-prompt "$3" \
    --sample "$WORK/sample.jsonl" --queries "$here/queries.tsv" \
    --server "http://127.0.0.1:$PORT" --server-pid "$server" \
    --watch "live=http://127.0.0.1:3001/healthz" --watch "QA=http://127.0.0.1:3002/healthz" \
    --watch "live through Caddy=https://news-api.informedcrew.com/healthz" \
    --pg-cmd "${psql[*]@Q}" \
    --baseline-seconds "$BASELINE_SECONDS" --max-minutes "$MAX_MINUTES" --out "$WORK/$1"
  stop_server
}

# The 256-size numbers come from the same vectors, shortened, so they need no run of their own.
# t2 also tries the clustering prompt, so t1 against t2 is not a pure thread comparison.
run t1 1 document
run t2 2 clustering

{
  echo "NEWS-479 embedding test, $(TZ=America/New_York date '+%b %-d, %Y, %-I:%M %p ET')"
  grep -m1 'model name' /proc/cpuinfo
  echo
  cat "$WORK/t1.txt" "$WORK/t2.txt"
  echo
  echo "Last lines of each feeder log (the 15-minute runs during the test should show no failures):"
  for f in /var/log/informed-news-feeders/*.log; do
    if [ -f "$f" ]; then echo "-- ${f##*/}"; tail -n 6 "$f"; fi
  done
} > "$WORK/report.txt"
echo
echo "Finished. The report is $WORK/report.txt"
