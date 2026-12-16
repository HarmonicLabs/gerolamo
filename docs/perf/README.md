# Profiling runbook

Roadmap Phase B CPU/RAM profiling. Baseline comparison: `docs/PERF_MAINNET.md`
(2026-12-09). Dated measured runs and their table: `docs/perf/RESULTS.md`; raw logs:
`docs/perf/results/`.

Run from the repo root, with Bun on PATH:

```sh
export PATH="$HOME/.bun/bin:$PATH"
```

Store every run as `docs/perf/results/<YYYY-MM-DD>-<tool>-<what>.txt` (sync-race also
keeps its `.csv`), then add the numbers to the matching date table in
`docs/perf/RESULTS.md`. Never overwrite a dated file: rerun as `-b`, `-c`, ... .

## `scripts/benchmark-sync.ts` — rate + sync profile

Header command (the URL default is 3040; use the node's real HTTP API):

```sh
bun scripts/benchmark-sync.ts --url http://127.0.0.1:3040 --seconds 30 --interval 5
```

For the mainnet producer: `--url http://192.168.1.180:3030`. It samples `/metrics`
every `--interval` for `--seconds` and prints JSON: `tipStart`/`tipEnd`/`tipDelta`,
`blocksAppliedStart`/`blocksAppliedEnd`/`appliedDelta`, `blocksPerSecByTip`,
`halted`, the cumulative `sync.profile`, and per-interval `samples`.

Reading it:

- `tipSlot` is a slot number, not a block height. `blocksPerSecByTip` is
  `tipDelta / elapsedSec`, so it is slots/s; use `appliedDelta / elapsedSec` for
  blocks/s. At tip a node can advance ~1.6 slots/s while applying ~0.03 blocks/s
  (one block per ~20 s); during sync compare `appliedDelta` and `samples`.
- `halted` must be `null`/false for a healthy run.
- `sync.profile.phases` is `{ms, count}` accumulated since process start (not reset
  by this script); `perBlockMs` is `phase.ms / blocks`. Use `perBlockMs` for a
  like-for-like comparison; hot sync phases are `blk.rules.deliver`,
  `blk.ldgflush`, `rng.blocks.apply`, `blk.nonce`, `blk.validate`/`blk.apply`.
  `blk.store` is block-store I/O and `rng.gap` is idle wait, not CPU. Detailed CPU
  attribution comes from `bun --cpu-prof` below, not from these wall timers.

## `scripts/cpuprofile-top.ts` — summarise a Bun/Chrome CPU profile

Header command:

```sh
bun scripts/cpuprofile-top.ts <file.cpuprofile> \
  [--top 40] [--incl applyBlock,validateBlock] [--file-top 15] [--callers join,BigInt]
```

Example with a real profile:

```sh
bun scripts/cpuprofile-top.ts /tmp/perf/at-tip.cpuprofile --top 40 --file-top 15
```

It prints sampled time, self time per function (top `--top`) and per file (top
`--file-top`), plus optional inclusive time for named ancestors (`--incl`, prefix
match) and native/builtin caller attribution (`--callers`). `--weight next|prev|count`
(default `next`) decides what one sample is worth: `next` = time until the following
sample (DevTools convention); `prev` = gap before it (the old rule that charged idle
wait to the function after it); `count` = one per sample. Idle/await I/O is still
charged to a neighbour under `next`, so compare a small entry with `--count` before
trusting it. Empty URLs show as `(native)`; that is where `--callers` helps (e.g.
`--callers join,BigInt` says who pays for native work).

## `scripts/mempool-bench.ts` — admission and revalidation latency

Header command:

```sh
bun scripts/mempool-bench.ts [--n 200] [--workers 1]
```

Generates `--n` signed chained transactions against an in-memory ledger and admits
them (first transaction is the warm-up, so output reports `N - 1`), then advances
the tip by 20 slots and re-applies the whole mempool. Two summary lines at the end
(of the INFO `accept` log noise) give per-tx admission p50/p90/max, worst 1 ms
timer lag (event-loop stall — what the sync loop sharing the thread feels), and
revalidation total/ms-per-tx and its worst stall. `--workers` sets ValidationPool
worker count (`0` disables the pool). Compare admission and revalidation ms and
stalls against the stored baseline; watch for growth in worst stall first.

## `scripts/plutus-bench.ts` — phase-2 timing on replay jobs

Header command:

```sh
bun scripts/plutus-bench.ts <job.json>... [--runs 3] [--no-old] \
  [--plutus-shadow-ms 600000] [--plutus-shadow-max-cpu 100000000000] \
  [--plutus-shadow-step-cpu 100000000000]
```

Concrete run over checked-in real preview fixtures:

```sh
bun scripts/plutus-bench.ts src/consensus/__fixtures__/plutus-preview-95107576-0.json --runs 3
```

Jobs are dumped by `scripts/plutus-replay.ts <immutable dir> --params <db> --dump-dir <dir>`
(trimmed ones live in `src/consensus/__fixtures__/plutus-preview-*.json`). For each
job it times `rules/phase2.ts` (`new`, minimum of `--runs` runs, `ok=true/false`)
and, unless `--no-old`, the previous shadow evaluator once (`old`, plus
`agrees`/`mismatch`/`skipped`). `new` ms is the current cost and should be compared
with stored baselines; `old` is a reference and may be slower (or faster on heavy
scripts), while `agrees` is the correctness signal. The three `--plutus-shadow-*`
flags cap the legacy shadow only.

## `scripts/sync-race.mjs` — compare nodes on one clock

Header command:

```sh
bun scripts/sync-race.mjs \
  --gerolamo http://127.0.0.1:3030 \
  --dingo    http://127.0.0.1:12798 \
  --amaru    /media/bakon/data/cardano/amaru/logs/amaru-run.log \
  --every 10 --out /tmp/sync-race.csv \
  --milestones 100000,500000,1000000,2000000,4490511,5000000
```

Pass at least one source; `--out` is optional. Add `--duration <seconds>` to stop
automatically (otherwise Ctrl-C prints the report). Sources: Gerolamo
`/api/v0/blocks/latest` (`height`, `slot`), Dingo Prometheus
`cardano_node_metrics_blockNum_int` / `slotNum_int`, Amaru log newest `slot` /
`block_height` (Amaru height is unknown when its log has no height). The CSV has
`ts,node,height,slot`; the final report is wall seconds to each milestone block
height (`--milestones` are heights, not slots) and average blocks/s per node.
Compare only against the same upstream, one node at a time. At tip no new height
is reached and the rate is expected to be `0.0`; use it for a from-genesis /
from-checkpoint race.

## `bun --cpu-prof` on the node

Bun's runtime flags profile the main thread; the AOT binary cannot take these
runtime flags, so profile the source launch using the same flags as the node you
would run (`src/index.ts start-gerolamo`):

```sh
export PATH="$HOME/.bun/bin:$PATH"
mkdir -p /tmp/perf

bun --cpu-prof --cpu-prof-dir=/tmp/perf --cpu-prof-name=at-tip.cpuprofile \
  src/index.ts start-gerolamo --network mainnet --config <config.json> --db-path <db>

# leave it at tip for 60-120 s, then stop gracefully; the profile is written on exit
kill -INT <pid>

bun scripts/cpuprofile-top.ts /tmp/perf/at-tip.cpuprofile \
  --top 40 --file-top 15 --incl applyBlock,validateBlock --callers join,BigInt
```

For a sync profile start a syncing node (preview/devnet, or a checkpoint) with
`--cpu-prof-name=sync.cpuprofile`, let it run a 120 s window, `SIGINT` it, then
summarise with `--incl` over the functions seen in the top list (typically
`applyBlock`, `validateBlock`, `deliver`, `flush`). `--cpu-prof-interval` defaults
to 1000 µs; do not `kill -9` (the profile is lost). Never start a second node on
the same DB as the live producer; take at-tip profiles at a planned restart.
`--cpu-prof-dir` / `--cpu-prof-name` choice is free; the file is Chrome format and
`cpuprofile-top.ts` is the summariser. Store the summary (not the multi-MB
`.cpuprofile`) as `docs/perf/results/<date>-at-tip-cpu.txt` or `-sync-cpu.txt`.

## Interpretation quick checks

- CPU percentages in `/metrics.process.cpuPercent` are 100 = one full core and
  can exceed 100 with worker threads; it is a delta since the previous `/metrics`
  poll, so poll every 5 s and average.
- `/metrics.process` gives `rssBytes`, `heapUsedBytes`, `heapTotalBytes`,
  `externalBytes`, `arrayBuffersBytes`; `/metrics.sync.workerHeaps` lists per-worker
  heaps. `/proc/<pid>/status` (VmRSS/VmHWM/RssAnon/RssFile) is the ground truth on
  the node host.
- Target numbers and the exact snapshot procedure are in `docs/perf/targets.md`.
