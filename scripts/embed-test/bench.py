# /// script
# requires-python = ">=3.11"
# dependencies = ["sqlite-vec==0.1.9"]
# ///
"""NEWS-479: can the VPS carry EmbeddingGemma 2, and are its matches right?

run.sh starts llama-server and calls this once per setting. It talks only to that server and to
the site's own health checks. sqlite-vec is the throwaway index; production uses pgvector.
Adapted from the script in the Dec 18 local model plan.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import shlex
import signal
import sqlite3
import statistics
import struct
import subprocess
import sys
import threading
import time
import urllib.request
from collections import Counter
from pathlib import Path

import sqlite_vec

FULL_DIMS = 768
# From Google's EmbeddingGemma 2 model card. "document" is for search; "clustering" is the
# symmetric prompt Google gives for grouping like with like.
DOC_PROMPTS = {
    "document": "title: {title} | text: {text}",
    "clustering": "task: clustering | query: {title}\n{text}",
}
QUERY_PROMPT = "task: search result | query: {query}"

# "Response times don't move": the median within 20 ms and the 95th percentile within 50 ms of
# the baseline taken just before, with no more failed checks than the baseline had.
MOVE_P50_MS = 20
MOVE_P95_MS = 50


def embed(server: str, texts: list[str]) -> tuple[list[list[float]], int]:
    """Return full-size vectors and the number of tokens read."""
    body = json.dumps({"input": texts, "model": "bench"}).encode()
    req = urllib.request.Request(
        f"{server}/v1/embeddings", data=body, headers={"Content-Type": "application/json"}
    )
    with urllib.request.urlopen(req, timeout=600) as resp:
        answer = json.load(resp)
    vectors = [d["embedding"] for d in sorted(answer["data"], key=lambda d: d["index"])]
    for v in vectors:
        if len(v) != FULL_DIMS or not all(isinstance(x, (int, float)) and math.isfinite(x) for x in v) or not any(v):
            sys.exit(f"Bad vector from the model ({len(v)} values, or some are not numbers). Stop and report this.")
    return vectors, answer.get("usage", {}).get("prompt_tokens", 0)


def cut(v: list[float], dims: int) -> list[float]:
    """Shorten a vector the Matryoshka way: keep the first values, then normalise again."""
    v = v[:dims]
    norm = math.sqrt(sum(x * x for x in v))
    return [x / norm for x in v]


def pack(v: list[float]) -> bytes:
    return struct.pack(f"{len(v)}f", *v)


def pctl(values: list[float], q: float) -> float:
    s = sorted(values)
    return s[min(len(s) - 1, math.ceil(q * len(s)) - 1)]


class Index:
    def __init__(self, vectors: list[list[float]], dims: int):
        self.dims = dims
        self.db = sqlite3.connect(":memory:")
        self.db.enable_load_extension(True)
        sqlite_vec.load(self.db)
        self.db.enable_load_extension(False)
        self.db.execute(f"CREATE VIRTUAL TABLE vec USING vec0(e float[{dims}] distance_metric=cosine)")
        self.packed = [pack(cut(v, dims)) for v in vectors]
        self.db.executemany("INSERT INTO vec(rowid, e) VALUES (?, ?)", enumerate(self.packed))

    def near(self, vector: bytes, k: int) -> list[tuple[int, float]]:
        return self.db.execute(
            "SELECT rowid, distance FROM vec WHERE e MATCH ? AND k = ? ORDER BY distance", (vector, k)
        ).fetchall()


class Watch:
    """Times the site's checks and a small Postgres read every 2 seconds, and tracks free memory."""

    def __init__(self, urls: dict[str, str], pg_cmd: str | None):
        self.urls = urls
        self.phase = "baseline"
        self.ms: dict[tuple[str, str], list[float]] = {}
        self.fails: Counter = Counter()
        self.min_free_mb = math.inf
        self.stop = threading.Event()
        self.threads = [threading.Thread(target=self._http, args=item, daemon=True) for item in urls.items()]
        self.threads.append(threading.Thread(target=self._memory, daemon=True))
        self.pg = None
        if pg_cmd:
            self.pg = subprocess.Popen(
                shlex.split(pg_cmd), stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT, text=True, bufsize=1,
            )
            self.threads.append(threading.Thread(target=self._postgres, daemon=True))
        for t in self.threads:
            t.start()

    def _add(self, name: str, ms: float) -> None:
        self.ms.setdefault((name, self.phase), []).append(ms)

    def _http(self, name: str, url: str) -> None:
        while not self.stop.wait(2):
            phase, t0 = self.phase, time.perf_counter()
            try:
                with urllib.request.urlopen(url, timeout=10) as r:
                    r.read()
                if phase == self.phase:
                    self._add(name, (time.perf_counter() - t0) * 1000)
            except OSError:
                self.fails[(name, phase)] += 1

    def _postgres(self) -> None:
        assert self.pg and self.pg.stdin and self.pg.stdout
        name = "Postgres read"
        try:
            self.pg.stdin.write("\\timing on\n")
            while not self.stop.wait(2):
                phase = self.phase
                self.pg.stdin.write("SELECT count(*), max(occurred_at) FROM story_entries;\n")
                for line in self.pg.stdout:
                    if line.startswith("Time:"):
                        if phase == self.phase:
                            self._add(name, float(line.split()[1]))
                        break
                    if "ERROR" in line or "FATAL" in line:
                        self.fails[(name, phase)] += 1
                        break
                else:
                    raise OSError("psql ended")
        except (OSError, ValueError):
            if not self.stop.is_set():
                self.fails[(name, self.phase)] += 1

    def _memory(self) -> None:
        while not self.stop.wait(1):
            for line in Path("/proc/meminfo").read_text().splitlines():
                if line.startswith("MemAvailable:"):
                    self.min_free_mb = min(self.min_free_mb, int(line.split()[1]) / 1024)

    def finish(self) -> dict:
        self.stop.set()
        if self.pg:
            self.pg.terminate()
        out = {}
        for name in [*self.urls, *(["Postgres read"] if self.pg else [])]:
            row: dict = {}
            for phase in ("baseline", "embedding"):
                values = self.ms.get((name, phase), [])
                row[phase] = {
                    "checks": len(values),
                    "failed": self.fails[(name, phase)],
                    "p50_ms": round(pctl(values, 0.5), 1) if values else None,
                    "p95_ms": round(pctl(values, 0.95), 1) if values else None,
                }
            b, e = row["baseline"], row["embedding"]
            row["steady"] = (
                b["checks"] > 0 and e["checks"] > 0 and e["failed"] <= b["failed"]
                and e["p50_ms"] <= b["p50_ms"] + MOVE_P50_MS and e["p95_ms"] <= b["p95_ms"] + MOVE_P95_MS
            )
            out[name] = row
        return out


def cpu_times() -> list[int]:
    return [int(x) for x in Path("/proc/stat").read_text().splitlines()[0].split()[1:9]]


def peak_ram_mb(pid: int) -> float:
    for line in Path(f"/proc/{pid}/status").read_text().splitlines():
        if line.startswith("VmHWM:"):
            return round(int(line.split()[1]) / 1024)
    sys.exit("Could not read llama-server's peak memory.")


def same_story(items: list[dict], index: Index) -> dict:
    """For items whose story has at least 3 in the sample: is the nearest other item in that story?"""
    stories = Counter(i["story"] for i in items if i["story"])
    hits = total = 0
    chance = 0.0
    for n, item in enumerate(items):
        if stories.get(item["story"], 0) < 3:
            continue
        nearest = next(r for r, _ in index.near(index.packed[n], 3) if r != n)
        total += 1
        hits += items[nearest]["story"] == item["story"]
        chance += (stories[item["story"]] - 1) / (len(items) - 1)
    if not total:
        return {"checked": 0}
    return {"checked": total, "right_pct": round(100 * hits / total), "by_chance_pct": round(100 * chance / total)}


def main() -> None:
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--sample", type=Path, required=True)
    ap.add_argument("--queries", type=Path, required=True)
    ap.add_argument("--server", required=True)
    ap.add_argument("--server-pid", type=int, required=True)
    ap.add_argument("--label", required=True)
    ap.add_argument("--doc-prompt", choices=sorted(DOC_PROMPTS), default="document")
    ap.add_argument("--watch", action="append", default=[], metavar="NAME=URL")
    ap.add_argument("--pg-cmd", help="a psql command to time a small read with")
    ap.add_argument("--baseline-seconds", type=int, default=180)
    ap.add_argument("--max-minutes", type=float, default=60, help="stop embedding after this long")
    ap.add_argument("--max-chars", type=int, default=6000)
    ap.add_argument("--batch", type=int, default=8)
    ap.add_argument("--out", type=Path, required=True, help="writes OUT.json and OUT.txt")
    args = ap.parse_args()

    items = [json.loads(line) for line in args.sample.read_text().splitlines() if line.strip()]
    if len(items) < 20:
        sys.exit(f"Only {len(items)} items in the sample. Stop and report this.")

    def doc(item: dict) -> str:
        text = item["text"][: args.max_chars] or item["title"]
        return DOC_PROMPTS[args.doc_prompt].format(title=item["title"] or "none", text=text)

    embed(args.server, [doc(items[0])])  # warm up

    watch = Watch(dict(w.split("=", 1) for w in args.watch), args.pg_cmd)
    print(f"[{args.label}] Timing the site for {args.baseline_seconds} s before embedding ...", flush=True)
    time.sleep(args.baseline_seconds)

    print(f"[{args.label}] Embedding {len(items)} items ...", flush=True)
    watch.phase = "embedding"
    vectors: list[list[float]] = []
    tokens = 0
    seconds_by_kind: Counter = Counter()
    done_by_kind: Counter = Counter()
    cpu0, t0 = cpu_times(), time.perf_counter()
    # One kind per request, so each kind gets its own speed: Breaking and CFP rows are only
    # headlines, and would flatter the speed of full entries.
    # Entries go first, so a run that hits the time limit has still covered them.
    items.sort(key=lambda i: (i["kind"] != "entry", i["kind"]))
    start = 0
    while start < len(items) and time.perf_counter() - t0 < args.max_minutes * 60:
        kind = items[start]["kind"]
        batch = [i for i in items[start : start + args.batch] if i["kind"] == kind]
        t1 = time.perf_counter()
        vecs, used = embed(args.server, [doc(i) for i in batch])
        seconds_by_kind[kind] += time.perf_counter() - t1
        done_by_kind[kind] += len(batch)
        vectors += vecs
        tokens += used
        start += len(batch)
        if start // 100 != (start - len(batch)) // 100:
            print(f"  {start}/{len(items)}", flush=True)
    secs = time.perf_counter() - t0
    asked, items = len(items), items[:start]

    # Eight article-length texts, for the raw feeds planned later.
    longest = "\n\n".join(f"{i['title']}\n{i['text']}" for i in items)
    longs = [longest[n * 6000 : (n + 1) * 6000] for n in range(8)]
    longs = [t for t in longs if len(t) == 6000]
    long_secs = None
    if longs:
        t1 = time.perf_counter()
        for text in longs:
            embed(args.server, [DOC_PROMPTS["document"].format(title="none", text=text)])
        long_secs = (time.perf_counter() - t1) / len(longs)
    cpu1 = cpu_times()
    site = watch.finish()

    full = Index(vectors, FULL_DIMS)
    small = Index(vectors, 256)
    sizes = {"768": full, "256": small}

    searches, latencies = [], []
    if args.doc_prompt == "document":
        def search(q: str) -> dict:
            t1 = time.perf_counter()
            qv = embed(args.server, [QUERY_PROMPT.format(query=q)])[0][0]
            top = full.near(pack(cut(qv, FULL_DIMS)), 5)
            latencies.append((time.perf_counter() - t1) * 1000)
            return {"query": q, "768": top, "256": small.near(pack(cut(qv, 256)), 5)}

        for line in args.queries.read_text().splitlines():
            if line.strip():
                en, other = line.split("\t")
                a, b = search(en), search(other)
                shared = {d: len({r for r, _ in a[d]} & {r for r, _ in b[d]}) for d in sizes}
                searches.append({"english": a, "other": b, "shared_top5": shared})

    # Each story's own title as a search: how many of the top 5 are from that story?
    title_hits = {}
    if args.doc_prompt == "document":
        counts = Counter(i["story"] for i in items if i["story"])
        titles = {i["story"]: i["storyTitle"] for i in items if counts.get(i["story"], 0) >= 5}
        if titles:
            found = [(s, search(t)) for s, t in titles.items()]
            title_hits = {
                d: round(100 * statistics.mean(sum(items[r]["story"] == s for r, _ in f[d]) / 5 for s, f in found))
                for d in sizes
            }
            title_hits["stories"] = len(titles)

    pairs = set()
    for n in range(len(items)):
        for r, dist in full.near(full.packed[n], 3):
            if r != n:
                pairs.add((round(dist, 4), min(n, r), max(n, r)))
    closest = sorted(pairs)[:25]

    spent = [b - a for a, b in zip(cpu0, cpu1)]
    ram = peak_ram_mb(args.server_pid)
    per_hour = round(len(items) / secs * 3600)
    by_kind = {k: round(done_by_kind[k] / seconds_by_kind[k] * 3600) for k in done_by_kind}
    result = {
        "label": args.label,
        "doc_prompt": args.doc_prompt,
        "cpus": os.cpu_count(),
        "items_in_sample": asked,
        "items_embedded": len(items),
        "stopped_early": len(items) < asked,
        "avg_tokens": round(tokens / len(items)),
        "tokens_per_second": round(tokens / secs),
        "items_per_hour": per_hour,
        "items_per_hour_by_kind": by_kind,
        "count_by_kind": dict(done_by_kind),
        "long_articles_per_hour": round(3600 / long_secs) if long_secs else None,
        "search_ms_median": round(statistics.median(latencies), 1) if latencies else None,
        "search_ms_worst": round(max(latencies), 1) if latencies else None,
        "llama_server_peak_ram_mb": ram,
        "lowest_free_memory_mb": round(watch.min_free_mb),
        "cpu_steal_pct": round(100 * spent[7] / max(1, sum(spent)), 1),
        "site": site,
        "same_story_nearest": {d: same_story(items, i) for d, i in sizes.items()},
        "story_title_search_top5_pct": title_hits,
    }

    def name(r: int) -> str:
        i = items[r]
        return f"[{i['kind']}{' ' + i['story'] if i['story'] else ''}] {' '.join(i['title'].split())[:110]}"

    lines = [f"== {args.label} ==", json.dumps(result, indent=1, ensure_ascii=False), ""]
    lines.append("Bars (numbers only; the matches below are judged by eye)")
    bars = [
        ("1,000 items an hour, all kinds and full entries alone", min(per_hour, by_kind.get("entry", 0)) >= 1000,
         f"{per_hour} and {by_kind.get('entry', 0)}"),
        ("llama-server under 1,500 MB", ram < 1500, f"{ram}"),
        ("site response times steady", bool(site) and all(s["steady"] for s in site.values()),
         ", ".join(k for k, s in site.items() if not s["steady"]) or "all steady"),
    ]
    if latencies:
        bars.insert(1, ("search under 200 ms (median)", statistics.median(latencies) < 200, f"{result['search_ms_median']}"))
    lines += [f"  {'PASS' if ok else 'FAIL'}  {what}: {value}" for what, ok, value in bars]
    if searches:
        lines += ["", "Searches (top 5 at 768; how many of the 5 both languages share, at 768 and 256)"]
        for s in searches:
            lines.append(f"\n  shared {s['shared_top5']['768']}/5 at 768, {s['shared_top5']['256']}/5 at 256")
            for side in ("english", "other"):
                lines.append(f"  {s[side]['query']}")
                lines += [f"    {d:.3f} {name(r)}" for r, d in s[side]["768"]]
    lines += ["", "25 closest pairs (possible duplicates)"]
    for d, a, b in closest:
        lines += [f"  {d:.3f} {name(a)}", f"        {name(b)}"]
    Path(f"{args.out}.txt").write_text("\n".join(lines) + "\n")
    Path(f"{args.out}.json").write_text(json.dumps(result, indent=2, ensure_ascii=False) + "\n")
    print(f"[{args.label}] Done: {args.out}.txt", flush=True)


if __name__ == "__main__":
    main()
