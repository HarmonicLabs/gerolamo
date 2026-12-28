# B5 RSS breakdown — mainnet producer

Measured 2026-12-18 (30 s window, 6 samples every 6 s) against the live producer at
`192.168.1.180` (`pid 12418`, uptime ~18.8 h, tip ~206,024,121, epoch 674, 3,455–3,456
blocks applied). Sources: `/metrics` JSON, `/proc/12418/status`, `/proc/12418/smaps`,
`/proc/12418/smaps_rollup`, `/proc/12418/maps`, `/proc/12418/numa_maps`, `free -m`.
Raw samples: `docs/perf/results/2026-12-18-rss-b5-sample.txt`.

## Bottom line

**The 10.33 GB RSS is 87.6 % LMDB file-backed page cache, not JS.**
`ledger/data.mdb` (17.3 GB, read-only `r--s` shared mapping with the default 64 GiB
mapSize / VmSize) has **9.05 GB resident** (≈2.21 M 4 KiB pages) in this process's
page tables. The JS heap is only 0.69 GB. The existing `Memory:` log's "unaccounted
native" (~9.4 GB) is almost all this mapping — `mmap` pages count in `VmRSS` as
`RssFile`/private-clean while the host reports them as `buff/cache`, not `used`.

| Component (mean of 6 samples) | Size (GB, 10^9 bytes) | Share of VmRSS |
|---|---:|---:|
| **VmRSS** (`/proc/status`) | **10.33** (10.32–10.36) | 100 % |
| **VmHWM** peak (same sample; not reset until restart) | **10.72** | — |
| **`ledger/data.mdb` map** (`/proc/smaps`, `r--s`, 64 GiB VMA) | **9.05** | **87.6 %** |
| `RssFile` total (data.mdb + binary + libs) | 9.11 | 88.2 % |
| `RssAnon` total (JS heap + external + workers + libc) | 1.22 (1.21–1.25) | 11.8 % |
| — `process.heapUsedBytes` (main JS heap) | 0.69 | 6.7 % |
| — `process.externalBytes` (JSC native, incl. `arrayBuffersBytes` 0.044) | 0.62 | 6.0 % |
| — sum of 8 `sync.workerHeaps` | 0.062 | 0.6 % |
| — `gerolamo-aot` text mapping / `[heap]` / `[stack]` / libs | 0.056 / 0.043 / 0.004 / <0.01 | 0.5 % / 0.4 % |
| `/metrics.process.rssBytes` (same window) | 10.33 (10.32–10.36) | — |

`heapTotalBytes` reported 0.16–0.17 GB while `heapUsedBytes` was 0.69 GB (Bun metric quirk);
treat heapUsed as the main-heap figure.

Host context during the sample: MemTotal 15.998 GB, used 1.68 GB, buff/cache 14.33 GB,
MemAvailable 14.32 GB, Cached 14.41 GB, Mapped 9.07 GB, swap 0. Clean file pages are
never evicted under this pressure, so the 9.05 GB mapping stays resident for the life of
the process.

Live `/metrics` counters used to bound the other suspects:
`utxoCount` 10,742,038; `spentRows` `{known 8562, recent 15587, db 14653, preread 17016}`;
`recentBlocks` 12; `blockStore` `{mode primary, chunks 9537, volatileBlocks 2571}`;
`ledgerStore` `{mode lmdb, volatileBlocks 2160, volatileBytes 28_582_962, dual checked 0}`;
`governanceRules` `{strict, blocks 1474, txs 3244, failures 0}`; `genesisUtxos` 0;
`mempool` count 0; `plutus` `{enforce, evaluated 13928}`; `sync.validationWorkers` 8;
`sync.blocksApplied` 3455→3456; peers 60 (hot 3 / warm 6 / cold 51).

## Ranked suspects

1. **LMDB `data.mdb` mmap (measured 9.05 GB, 87.6 %) — dominant.** LMDB maps the whole
   file itself (no separate LMDB cache); resident pages are OS page-cache pages faulted
   into this process. They accumulate through normal reads because Linux readahead /
   fault-around pulls up to 16–32 pages (64–128 KiB) per miss, and the 64 GiB map means
   nothing trims it. RSS = mapped pages, so this alone keeps `VmRSS` above 10 GB.
   `utxoCount` 10.74 M is served through this LMDB (no in-process UTxO map in `lmdb` mode).
2. **JS main heap (0.69 GB, 6.7 %).** No single multi-GB structure found in config or
   source: volatile ledger diffs 28.6 MB (`ledgerStore.volatileBytes`), chunk index cache
   default `cacheChunks: 64` (17 KB primary files + a few KB secondary; tens of MB max),
   block-store volatile blocks (2571) and governance facts (1474 blocks / 3244 txs) are
   small. `govIndex` maps exist only for local-state-query use; `lsq-gov-index.json` is
   absent and N2C is disabled. UTxO maps are not retained in JS.
3. **JSC external/native (0.62 GB, 6.0 %).** Includes `arrayBuffersBytes` 0.044 GB,
   volatile block/diff bytes (28.6 MB) and transient crypto/Plutus buffers. Plutus phase 2
   is an in-process JS evaluator (no Wasm heap/cache found); 13,928 evaluations since
   uptime, so not a persistent gigabyte cache. The rest is not individually attributable
   without a heap snapshot (SIGUSR2) on the live process.
4. **Validation workers (0.062 GB total, 0.6 %).** 8 heaps 4–16 MB each; tiny.
5. **Block/governance indexes and chunk cache (<0.05 GB).** Counts above; not material.
6. **AOT binary + libs (~0.06 GB file-backed):** `gerolamo-aot` 56 MB text + `[heap]`
   43 MB; constant.

Ranking method: file-backed bytes are attributed per VMA from `/proc/smaps`; anonymous
bytes come from `/proc/status` plus `/metrics.process`; per-structure sizes are bounded
by the `/metrics` counters and source/config scan. No live heap snapshot was taken
(read-only measurement requested).

## Config / knobs

- `ledgerStore: "lmdb"` (settings key `ledgerStore`, choices `sqlite|dual|lmdb`), `ledgerDir`
  `/home/debian/gerolamo/ledger`; `ledgerSqlWrites: false`; `lmdbLib` unset → system
  `liblmdb` (Debian 0.9.31). `LmdbEnv.open` uses default `mapSize` 64 GiB — virtual only,
  does not itself consume RSS; RSS is faulted file pages.
- No LMDB page-cache-size knob exists: LMDB relies on the OS page cache; the only way
  down is fewer pages faulted / dropping this process's PTEs.
- `chunkStore.cacheChunks` (constructor option, default 64) — not exposed in config.json /
  settings; lowering it saves only a few MB.
- `lsq.govCache` (setting `lsq.gov-cache`, default `<ledger-dir>/../lsq-gov-index.json`) —
  absent, LSQ inactive (N2C disabled).
- `plutus.*` (`plutusPhase2: enforce`, shadow settings) and `validation.workers` (8) —
  small contributors; changing them does not touch the 9 GB mapping.
- `indexProfile: "light"` already set; block-store/recent history maps are small.

## Trim applied (code; dry-run on live)

**Lever: drop the LMDB mapping's page-table entries periodically with
`madvise(MADV_DONTNEED)`; the OS page cache stays warm and reads refault.** No data is
touched: the mapping is read-only `MAP_SHARED`, and clean file pages are not discarded
from the cache, only the process's PTEs are zapped.

- `src/ledger/lmdb.ts`: `LmdbEnv.dropCache()` — Linux-only, best-effort; finds this
  environment's `data.mdb` VMA in `/proc/self/maps` and calls libc
  `madvise(addr, len, MADV_DONTNEED=4)` via `bun:ffi` (`libc.so.6`). No-op off Linux / if
  the map line is missing; never throws.
- `src/ledger/nodeLedgerStore.ts`: `trimLedgerMmapCache()` wraps it for the active store.
- `src/consensus/ConsensusOrchestratooor.ts`: the existing 5-minute worker-heap timer
  calls `trimLedgerMmapCache()` before sampling; logs
  `LMDB mmap trim: rss X -> Y GiB` when it frees >32 MiB. Runs between transactions
  (sync madvise in the timer), no block-path change.
- `src/ledger/lmdbDropCache.test.ts`: new unit test — writes/reads a 16 MB LMDB, calls
  `dropCache()`, asserts `VmRSS` fell by >1 MiB and reads still return the value. Passes.

Local synthetic measurements (scratch probe, Bun 1.4.5, liblmdb 0.9.31, 93 MB DB,
400 k × 200 B entries, 2000 random gets):

| Mode | RSS delta after 2000 gets | read time |
|---|---:|---:|
| default cold cache | +81,620 KiB (80 MB) | 60.9 ms |
| `MDB_NORDAHEAD` cold cache | +17,072 KiB (17 MB) | 127.9 ms |
| `MADV_DONTNEED` after default reads | **−81,028 KiB (rss 123,264 → 42,236 KiB)** | 4.4 ms (warm cache) |
| 1.7 GB / 415 k-page mmap `madvise` wall time | **16.5 ms** (extrapolated ≈90 ms for 2.2 M pages) | — |

`MDB_NORDAHEAD` (1-line open flag, sets `MADV_RANDOM`) shrinks cold-cache fault-in by ~4×
but makes random reads ~2× slower and, with an already-warm page cache (8–14 GB cached on
the producer), does not drop existing mapped pages. The periodic `MADV_DONTNEED` is the
direct, cheaper lever; `MDB_NORDAHEAD` is the smaller alternative left out.

**Dry-run expectation after approval + restart (NOT measured live):** first 5-minute tick
drops the mapped PTEs → `VmRSS`/`process.rssBytes` should fall from ~10.33 GB to ~1.3–1.6 GB
(9.05 GB mapping removed, plus the small working set faulted between trims); peak `VmHWM`
resets only at restart. Trim recurrence keeps PTE growth bounded (~0.1 s event-loop pause
every 5 min). No live restart has been done; verify with `/proc/<pid>/status` and
`/metrics.process.rssBytes` after the next approved restart.

## Re-measure

```bash
curl -sS http://192.168.1.180:3030/metrics | python3 -c 'import json,sys;d=json.load(sys.stdin);p=d["process"];print(p["rssBytes"],p["heapUsedBytes"],p["externalBytes"],d["ledgerStore"]["volatileBytes"],d["sync"].get("workerHeaps"))'
ssh -i ~/.ssh/gerolamo_pve_ed25519 debian@192.168.1.180 'grep -E "VmRSS|VmHWM|RssAnon|RssFile" /proc/12418/status; grep -A1 data.mdb /proc/12418/maps; free -m'
```
