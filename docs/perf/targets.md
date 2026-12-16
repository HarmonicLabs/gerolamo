# Profiling targets and snapshot procedure

Baseline reference: `docs/PERF_MAINNET.md` (2026-12-09, both nodes at epoch 672,
tip ~205,231,000, same host class). Dated measured runs: `docs/perf/RESULTS.md`,
raw logs in `docs/perf/results/`. Targets follow Roadmap Phase B (B3-B5).

## Targets

| Area | Measurement | Baseline (2026-12-09) | Target / pass condition |
|---|---|---|---|
| At-tip CPU | 30 s mean of `/metrics.process.cpuPercent` (100 = one core), cross-check `/proc/<pid>/stat` utime+stime | Gerolamo **14.2 %** of one core, cardano-node **0.9 %** | **≤ 2× cardano-node = ≤ 1.8 % of one core** (Roadmap B5). Not met: 14.2 % baseline; 16.8 % in the 2026-12-16 live snapshot (0.4–0.7 % idle between blocks, 51–54 % while applying a block). |
| RAM | `/metrics.process.rssBytes` at mainnet tip; `/proc/<pid>/status` VmRSS/VmHWM; heap breakdown (main heap/external/worker heaps/unaccounted native) | Gerolamo **10.05 GB** vs cardano-node **9.36 GB** | **RSS ≤ cardano-node RSS at the same chain point** (≤ 9.36 GB at the 2026-12-09 point; B5 hard cap ≤ 10 GB at mainnet tip), peak `VmHWM` included. 2026-12-16 producer snapshot: 4.63–5.32 GB (mean 4.92 GB) at slot 205.83M; same-point cardano-node reading still required to claim. |
| Sync rate | `appliedDelta / elapsedSec` from `scripts/benchmark-sync.ts` while syncing, plus `sync.profile.perBlockMs` | B1 sync profile per 13.8k blocks: `blk.rules.deliver` 21.6 s, `blk.ldgflush` 9.3 s, `rng.blocks.apply` 5.9 s, `blk.nonce` 3.0 s; from-genesis mainnet average 313 blocks/s (`docs/SYNC_RACE.md`, 2026-09-03) | **Stable**: same checkpoint/config run within 10 % of the last stored run, `halted: null`, `appliedDelta > 0`, and **≥ 300 blocks/s average on a mainnet from-genesis replay** (313 blocks/s baseline). `blocksPerSecByTip` is slots/s, not blocks/s. |
| AOT startup | wall time from process start to first HTTP 200 `/health` (same DB, config, chain state); record cold start | ~100 s to serving on mainnet (Gerolamo), ~3 h for cardano-node (`docs/PERF_MAINNET.md`); pre-change JIT time recorded alongside | **AOT startup ≤ JIT startup** (Roadmap B5) and no more than the recorded cold-start baseline for the same chain/DB (100 s reference; re-baseline if chain/DB grew). Record both absolute times and the binary build id. |

CPU and RSS targets are absolute at-tip budgets; sync and startup are regression
targets measured before/after every change that touches the hot path. A run is
valid only when its raw log is stored under `docs/perf/results/` and its numbers
are added to `docs/perf/RESULTS.md`.

## Snapshot procedure

All commands are from the repo root or the node host as noted; set
`export PATH="$HOME/.bun/bin:$PATH"` before Bun commands. Use dated filenames
`<YYYY-MM-DD>-<name>.txt` in `docs/perf/results/`; keep the `.cpuprofile` in
`/tmp/perf` (the summary is what is committed).

### 1. CPU profile at tip (`bun --cpu-prof` → `cpuprofile-top.ts`)

Profile the source launch (Bun runtime flags do not apply to the AOT binary), at a
planned restart so the live producer is not duplicated on the same DB:

```sh
export PATH="$HOME/.bun/bin:$PATH"
mkdir -p /tmp/perf
bun --cpu-prof --cpu-prof-dir=/tmp/perf --cpu-prof-name=at-tip.cpuprofile \
  src/index.ts start-gerolamo --network mainnet --config <config.json> --db-path <db>
# let it run 60–120 s at tip, then stop gracefully (the profile is written on exit):
kill -INT <pid>
bun scripts/cpuprofile-top.ts /tmp/perf/at-tip.cpuprofile \
  --top 40 --file-top 15 --incl applyBlock,validateBlock --callers join,BigInt \
  | tee docs/perf/results/$(date -u +%F)-at-tip-cpu.txt
```

While it runs, take the 30 s CPU sample below (it gives the % of one core target;
the profile gives where it goes). For a **sync** snapshot start a syncing node
(preview/devnet, or a checkpoint) the same way with `--cpu-prof-name=sync.cpuprofile`,
let a 120 s sync window run, `SIGINT` it, and run `cpuprofile-top.ts` with `--incl`
names taken from the top self list (`blk.apply`, `blk.validate`, `deliver`,
`flush`, `rng.*` in the sync pipeline). Save as `...-sync-cpu.txt`. Save the
top-20 self/inclusive table for Phase B3 this way.

### 2. CPU / RSS / heap at tip (`/proc` + `/metrics`)

On the node host, with `$pid` the node's own PID (from `/metrics.process.pid`):

```sh
pid=$(curl -sS http://127.0.0.1:3030/metrics | python3 -c 'import json,sys; print(json.load(sys.stdin)["process"]["pid"])')
for i in $(seq 1 6); do
  curl -sS http://127.0.0.1:3030/metrics | python3 -c 'import json,sys; d=json.load(sys.stdin); p=d["process"]; s=d["sync"]; print(d["tipSlot"], p["cpuPercent"], p["rssBytes"], p["heapUsedBytes"], p["heapTotalBytes"], p["externalBytes"], p["arrayBuffersBytes"], sum(s.get("workerHeaps") or []))'
  sleep 5
done | tee docs/perf/results/$(date -u +%F)-at-tip-ram.txt
grep -E 'VmRSS|VmHWM|RssAnon|RssFile' /proc/$pid/status
kill -USR2 $pid    # writes <heap-dir>/heap-<ms>.json: rss/heap/external + top 60 classes
```

Columns: `tipSlot cpuPercent rssBytes heapUsedBytes heapTotalBytes externalBytes
arrayBuffersBytes workerHeapsSum`; average `cpuPercent` over the 30 s sample and
record `VmHWM` as peak RSS. `SIGUSR2` writes the heap summary to `--heap-dir`
(default cwd); point `--heap-dir` at a scratch dir for the node. The node also
logs a `Memory:` line every 5 minutes (rss, main heap, external, worker heaps,
worker external, unaccounted native) — read the latest from the node log/journal:
`grep 'Memory:' <log> | tail -1`. `unaccounted native` plus `/proc/$pid/status`
`RssFile` covers the LMDB mmap/page cache and block-store cache; the worker heaps
list is the JS worker contribution. During sync use the same loop for RSS peak
and the `sync.profile` block from `benchmark-sync.ts`.

### 3. AOT startup vs JIT

Stop the node first, then run the same store/config twice (AOT binary, then
`bun src/index.ts start-gerolamo ...`). Time to first successful `/health`:

```sh
start=$(date +%s%3N)
./dist/gerolamo-aot start-gerolamo --network mainnet --config <config.json> --db-path <db> &
pid=$!
until curl -fsS http://127.0.0.1:3030/health >/dev/null; do sleep 1; done
echo "$(( $(date +%s%3N) - start )) ms (AOT)"
kill -INT $pid
```

Record the same for the JIT (`bun src/index.ts`) launch; pass when AOT ≤ JIT and
the absolute time is within the baseline reference (100 s). Add the measurement
row to `docs/perf/RESULTS.md`.
