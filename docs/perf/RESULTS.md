# Measured profiling results — 2026-12-16

Raw outputs are in `docs/perf/results/2026-12-16-*.txt` (and `-sync-race.csv`). Bench
commands ran from the repo root on the dev host (13th Gen Intel i7-13700H, 20 threads,
Bun 1.5.0) around 05:10–05:33 UTC. The mainnet producer at
`http://192.168.1.180:3030` reported Intel Xeon E5-2670 v3, 8 vCPU, 16 GB, Bun 1.5.0,
pid 238102, epoch 674, tip ~205,831,xxx, uptime ~1 h. This is a dev-host benchmark
table; the target table in `docs/perf/targets.md` still needs a cardano-node reading
at the same chain point.

## Summary table

| Date (UTC) | Tool | Command | Measured result |
|---|---|---|---|
| 2026-12-16 | `mempool-bench.ts` | `bun scripts/mempool-bench.ts --n 200 --workers 1` | admitted 199 txs after 1 warm-up (1 worker): p50 **0.93 ms**, p90 **1.35 ms**, max **2.70 ms**; worst event-loop stall **1.9 ms**; revalidated 200 txs in **26.0 ms** (**0.13 ms/tx**), worst stall **7.4 ms** (`results/2026-12-16-mempool-bench.txt`) |
| 2026-12-16 | `plutus-bench.ts` | `bun scripts/plutus-bench.ts src/consensus/__fixtures__/plutus-preview-95107576-0.json src/consensus/__fixtures__/plutus-preview-61828322-0.json src/consensus/__fixtures__/plutus-preview-120070481-4.json src/consensus/__fixtures__/plutus-preview-64834939-0.json --runs 3` | 4 jobs, all `ok=true` and `agrees`; new phase-2 **1.2 / 105.0 / 133.3 / 2.3 ms**, old shadow **114 / 11 / 156 / 9 ms** (per job below; `results/2026-12-16-plutus-bench.txt`) |
| 2026-12-16 | `benchmark-sync.ts` | `bun scripts/benchmark-sync.ts --url http://192.168.1.180:3030 --seconds 30 --interval 5` | 30.056 s at tip: slot 205,831,696 → 205,831,745 (**+49 slots = 1.630 slots/s**), blocksApplied 187 → 188 (**+1 block = 0.033 blocks/s**), `halted: null`; profile cumulative 188 blocks / 3,416,578 ms (`results/2026-12-16-benchmark-sync.txt`) |
| 2026-12-16 | live at-tip `/metrics` snapshot | 7 samples every 5 s (~30 s) on `192.168.1.180:3030` | CPU mean **16.8 %** of one core (idle samples 0.4–0.7 %, block-apply spikes 51.7–53.9 %); RSS **4.63–5.32 GB** (mean 4.92 GB); heap **2.09–2.78 GB** (mean 2.24 GB); external 0.95 GB; worker heaps 39.7 MB; 8 validation workers, 3 peers (`results/2026-12-16-attip-snapshot.txt`) |
| 2026-12-16 | `cpuprofile-top.ts` | `bun --cpu-prof --cpu-prof-dir=<scratch> --cpu-prof-name=mempool-sample.cpuprofile scripts/mempool-bench.ts --n 50 --workers 1` then `bun scripts/cpuprofile-top.ts <scratch>/mempool-sample.cpuprofile --top 8 --file-top 5` | 2.6 s sampled, 2026 samples; top self **ed25519 invert 45.7 % (1191 ms)**, `concat` 13.8 %, `bytesOf` (`witnesses.ts`) 9.9 %; top files ed25519 47.8 %, native 31.4 %, witnesses.ts 9.9 % (`results/2026-12-16-cpuprofile-top.txt`). This is a synthetic mempool-bench profile, not the mainnet at-tip profile (capture with `targets.md` procedure) |
| 2026-12-16 | `sync-race.mjs` | `bun scripts/sync-race.mjs --gerolamo http://192.168.1.180:3030 --every 5 --duration 20 --milestones 205832157,205832200,205832300 --out docs/perf/results/2026-12-16-sync-race.csv` | 20 s at tip: height 14,335,047 constant, slot 205,832,165, average **0.0 blocks/s**, 0 failed samples; milestones were slot numbers so none crossed (`results/2026-12-16-sync-race.txt`) |

## Plutus phase-2 per job (new = min of 3 runs; old = legacy shadow, one run)

| Fixture job | Redeemers / CPU | New | Old | Verdict |
|---|---|---:|---:|---|
| `plutus-preview-95107576-0.json` | V2, 1 redeemer, cpu 284,206,491 | 1.2 ms | 114 ms | `ok=true`, `agrees` |
| `plutus-preview-61828322-0.json` | V3, 1 redeemer, cpu 9,133,733,892 | 105.0 ms | 11 ms | `ok=true`, `agrees` |
| `plutus-preview-120070481-4.json` | V3/3/3/3, 4 redeemers, cpu 9,275,251,898 | 133.3 ms | 156 ms | `ok=true`, `agrees` |
| `plutus-preview-64834939-0.json` | V3, 1 redeemer, cpu 279,652,490 | 2.3 ms | 9 ms | `ok=true`, `agrees` |

Old is faster on the heaviest single-script job, so do not read `old` as a target;
`new` ms is the number to compare with stored baselines, and `agrees` is the
correctness check.

## `sync.profile` from the 30 s benchmark-sync sample

Cumulative since the node process started (188 blocks applied; wall 3,416,578 ms);
`perBlockMs` is the phase's mean wall time per applied block. `blk.store` is
block-store I/O and `rng.gap` is idle waiting, not CPU.

| Phase | perBlockMs | ms / count |
|---|---:|---:|
| `blk.store` | 2415.40 | 454,096 / 164 |
| `rng.gap` | 13714.35 | 2,578,297 / 169 |
| `blk.ldgflush` | 690.32 | 129,779 / 170 |
| `rng.blocks.apply` | 575.38 | 108,171 / 170 |
| `rng.after` | 488.65 | 91,866 / 170 |
| `blk.rules.deliver` | 241.14 | 45,335 / 28 |
| `blk.validate` | 197.36 | 37,103 / 188 |
| `rng.noncesnap` | 181.67 | 34,154 / 170 |
| `blk.apply` | 144.42 | 27,151 / 188 |
| `rng.commit` | 135.56 | 25,485 / 170 |
| `hdr.validate` | 42.90 | 8,066 / 430 |
| `rng.verify` | 25.19 | 4,735 / 182 |
| `blk.nonce` | 10.43 | 1,961 / 188 |
| `blk.rules.prep` | 12.44 | 2,339 / 36 |

This is an **at-tip** sample, not a sync run: 188 blocks over ~57 min of process
uptime, dominated by block-store I/O and idle gaps. The B1 sync-profile reference
(docs/PERF_MAINNET.md) is per 13.8k blocks synced: deliver 21.6 s, ldgflush 9.3 s,
ranges 5.9 s, nonce 3.0 s. A from-genesis/checkpoint sync must be measured with
`benchmark-sync.ts` again while blocks are actively applying (`appliedDelta/elapsedSec`).

## 2026-12-18 — B6 regression guard: `bun run bench`

First run of `bun run bench` (now `scripts/bench.ts` → `scripts/benchmark-sync.ts` + `scripts/mempool-bench.ts`) from the dev host against the mainnet producer `http://192.168.1.180:3030`:

- sync: 30.31 s at tip, slot 206,020,783 → 206,020,912 (tipDelta 129, 4.26 slots/s), `blocksApplied` 3279 → 3285 (+6), `halted: null`
- mempool: admitted 199/200 after warm-up, p50 **0.91 ms**, p90 **1.56 ms**, max 2.59 ms, worst event-loop stall 1.3 ms; revalidated 200 in 26.0 ms (0.13 ms/tx), worst stall 7.6 ms
- raw: `docs/perf/results/2026-12-18-0946-bench.txt`; command: `bun run bench --url http://192.168.1.180:3030`

Baseline deltas vs 2026-12-16 (`mempool-bench --n 200 --workers 1` p50 0.93 ms, p90 1.35 ms; `benchmark-sync` at tip): p50 -0.02 ms (0.91), p90 +0.21 ms (1.56) — within run-to-run noise; sync rate 4.26 slots/s at tip vs 49/30.056 s = 1.63 slots/s measured on the 16th (busy block production vs idle tip), not a like-for-like delta.

## 2026-12-18 — B5 live verify after LMDB mmap trim (dea371a)

Mainnet producer on `.180` restarted on AOT build `97101d57380db14270b2237d8ed19991` (binary sha `ae9150f9…`, built from HEAD via `scripts/build-aot.sh`, canary sha256 pin refreshed to `2511adf2…`): startup to serving ~88 s; after restart `/metrics.process.rssBytes` **1.33–1.5 GB** (was 10.33 GB, of which 9.05 GB LMDB file mmap — `docs/perf/RSS_BREAKDOWN.md`), `cpuPercent` 0.3–5.7 % bursts, tip advancing (206,066,702 → 206,066,805), `blocksApplied` 12, `halted: null`, `role producer`, `dryRun: false`, `leaderSlotsKnown: 1` (next leader slot 206,631,606), `nonceStartCheck: skipped` ("epoch-1 has no replayable start row"). CPU target (< 2x cardano-node baseline 0.9 %) still above (mean ~2–3 %); sync-rate stability not re-measured here.
