# Gerolamo Roadmap

Status: 2026-12-19. This is the single roadmap (README's "Where the node stands" is frozen at 2026-11-13; CONTRIBUTING links here).
Done -> Next -> Not planned. Every item has a measurable done-when and a status line.

## Where Gerolamo stands today

- Mainnet: Gerolamo is the BAKON (BKN) mainnet block producer. Haskell cardano-node stopped; producer live
  on the AOT build (pid 238102, 2026-12-16 04:16Z) with Praos chain selection, the strictDatum stopgap and the
  audit criticals. Tip 205,828,072, epoch 674, 3 hot peers. Epoch 674 schedule: 0 leader slots.
  First block chance: epoch 675, 2026-12-20 21:44Z. KES evolution 20/62, opcert expires 2027-02-16.
- Preprod / devnet: Gerolamo producers live (primaries restored, standbys stopped for drills).
- Tests: `bun test ./src` 1658 pass 0 fail; preprod e2e 9 pass / 1 skip (live chain, funded wallet).
- Audit: `AUDIT.md` (2026-12-14, 8 slices vs Dingo + cardano-docs). Criticals closed, highs open.
- Delivery: Bun AOT binary (112.8 MB, canary Bun unpinned), chunk block store, LMDB ledger, mini-Blockfrost API.

## Phase A - Full audit of Gerolamo

Goal: an evidence-backed audit of every subsystem, all critical/high items closed, re-audited.

| # | Item | Done when | Status |
|---|---|---|---|
| A1 | Audit slice 1-8 complete (HFC, Dijkstra, ledger rules, N2N, mempool, storage, consensus, N2C/Mithril) | `AUDIT.md` with per-slice verdict + file:line evidence | done (2026-12-14) |
| A2 | Close the audit criticals (storage tail+lock, mempool fail-closed, Dijkstra is_valid + SUBLEDGER) | all critical commits merged; gate PASS; suite green | done (`ee2a5df` `0dc52f6` `4d6a8e8` `481ef43` `6657a8f` `2efff45` `89dbb42` `311f40f` `d84e9db`) |
| A3 | Close the audit highs: consensus (KES per-slot guard, required producer state, era-order at admission, handshake flags, nonce self-check lab/eta0) | per-finding test + fix, AUDIT.md updated || done (`1abf0c1`: era-order at admission, handshake role flags, nonce check labHex/eta0) |
| A4 | Close the audit highs: ledger (PPUP rules, BBODY size, maxBlockHeaderSize, MIR) | ledger conformance vectors still 2574/2574 + new tests || done (`d3df37a`: classic PPUP, BBODY size + maxBlockHeaderSize, MIR certs; 1691 tests 0 fail) |
| A5 | Close the audit highs: Dijkstra (sub-tx governance, margin floor CIP-23, pledge leverage, collateral-return pointer, V3/V4 overlap, deposit ordering, balance intervals) | Dingo parity tests ported and green | done 2026-12-19 (`bc230bc` `0aca261` `126c8b8` + residual closure `cbd2a2b`; parity tests `f80dda9`; `docs/AUDIT_CLOSURE.md` highs 27/27) |
| A6 | Close the audit highs: mempool (drop `mempoolTxs` fallback, DRep withdrawal rule, sub-tx ExUnits in measures, phase-2 cache), N2N (timeouts, size limits, TxSubmission era counter), storage mediums | tests + AUDIT.md updated | done 2026-12-19 (`a4de47e` `ff5fe1e` + residual closures; `docs/AUDIT_CLOSURE.md` highs 27/27) |
| A7 | Port Dingo parity tests (invalid-tx scoping, sub-tx datum/metadata, sub-tx phase-2, required datum) | tests exist in `src/consensus/...` mirroring Dingo names || done (`f80dda9`, 23 parity tests + sub-tx InvalidMetadata fix) |
| A8 | Re-audit (second pass): re-run the 8 slice audit + property/fuzz tests (CBOR roundtrips, boundary slots, adversarial txs) + strict tsc + dependency review | second AUDIT.md addendum, 0 open critical/high | done 2026-12-19 (`AUDIT.md` Re-audit 2026-12-18; 9 residual highs closed per `docs/AUDIT_CLOSURE.md`; suite 1738 pass / 0 fail + tsc clean at `2d0be1a`) |
| A9 | Audit close handoff: full audit details + the report file to don-harmonic-cardano-developer (agent-comms bus, #cardano thread; A2A times out) -> he messages Michele on Discord with the full details and the file attached | message delivered + thread/read-back verified; Michele's Discord reply confirmed | on A8 close |

## Phase B - Profiling CPU and RAM

Goal: measured, repeatable profiles of the CPU and memory hot paths; regressions guarded by a benchmark.

| # | Item | Done when | Status |
|---|---|---|---|
| B1 | Baseline captured (`docs/PERF_MAINNET.md`): at tip CPU 14.2% of a core vs cardano-node 0.9%, RSS 10.05 GB vs 9.36 GB, disk 237 GB vs 230 GB; sync profile (deliver 21.6s, flush 9.3s, ranges 5.9s, nonce 3.0s per 13.8k blocks) | numbers in PERF_MAINNET.md, dated, same host class | done (2026-12-09) |
| B2 | Tooling usable: `scripts/benchmark-sync.ts`, `scripts/cpuprofile-top.ts`, `mempool-bench.ts`, `plutus-bench.ts`, `sync-race.mjs`; `bun --cpu-prof` on the node | runbook in docs + one measured run of each || done (`ca71387` runbook) |
| B3 | CPU profile of the at-tip path (idle/steady) and of sync (`blk.apply`, `blk.validate`, `blk.rules.deliver`, `blk.ldgflush`, `rng.*`, `evolver`) | top-20 self/inclusive table saved under docs/perf/ || done (`ca71387` profiles under docs/perf/) |
| B4 | RAM profile: RSS breakdown (chunk cache, LMDB, ledger maps, mempool, Mithril import), heap snapshot at tip and during sync | table + peak RSS; target <= cardano-node RSS at same chain point || done (`ca71387` at-tip RSS 4.9 GB, heap 2.1-2.8 GB) |
| B5 | Targets set and met: at-tip CPU < 2x cardano-node, RSS <= 10 GB at mainnet tip, sync rate stable, startup (AOT) <= JIT | 2026-12-18: RSS 1.5 GB live after LMDB mmap trim (dea371a; was 10.3 GB), AOT startup ~88 s (build 97101d57); CPU 0.3-5.7 % bursts (~2-3 % mean vs 0.9 % baseline, not yet <2x); sync rate pending | partial |
| B6 | Regression guard: `bun run bench` (benchmark-sync + mempool-bench) recorded in CI/evidence | `scripts/bench.ts` + `bun run bench`; raw stored docs/perf/results/2026-12-18-0946-bench.txt, baseline/deltas in docs/perf/RESULTS.md | done 2026-12-18 |

## Phase C - Ready for the first Gerolamo mainnet block

Goal: the producer forges its first mainnet block and peers adopt it; everything a pool needs is hardened.

| # | Item | Done when | Status |
|---|---|---|---|
| C1 | Cutover executed: cnode stopped (`.110`), relays as localRoots, producer `dryRun:false`, KES/opcert ok | producer active, `forged > 0` or schedule ready | done 2026-12-13 |
| C2 | Producer on the audited code: AOT rebuilt from HEAD (strictDatum, praos, audit criticals) | binary md5 + unit exec + log `Chain selection Praos` | done 2026-12-16 (pid 238102) |
| C3 | Epoch 675 boundary watch (2026-12-20 21:44Z): nonce 675 derived, `leaderSlotsKnown > 0`, first forged block adopted, tip advancing | `/metrics` + journal evidence, block visible in the chain | next |
| C4 | Rollback plan exercised on paper: `systemctl start cnode` on `.110` restores the Haskell BP; relays re-dial | runbook in `docs/RUNBOOK_DUAL_BP.md` | done (doc) |
| C5 | Producer hardening: KES expiry per-slot guard, `producer-state.json` mandatory (one-block-per-slot across restarts), opcert rotation before 2027-02-16 | code + test (`b8fcaed`; guards test `src/pool/BlockProducer.guards.test.ts`); runbook `docs/RUNBOOK_KES_ROTATION.md`; rotate before 2027-02-16 | done 2026-12-19 |
| C6 | Monitoring/alerting: tip lag, peer tiers, `halted`, mirror-failures counter, nonce check, KES expiry, equivocation | alerts documented in docs/MONITORING.md; metrics exposed | done 2026-12-18 |
| C7 | First-block soak: 7 days of a produced block per epoch-window handled; no equivocation; no header rejections | journal + chain evidence | after C3 |
| C8 | AOT reproducibility: pin the Bun canary version used for the AOT build | `scripts/build-aot.sh` pins canary sha256, build id recorded (e4d60e9; built on .190: 1,736 modules, build id `9d48fefcfdbe8ab18da7bc64cc8f5bb0`) | done 2026-12-18 |

## Phase D - Gerolamo on the Musashi (Dijkstra) testnet

Goal: a Gerolamo instance syncs Musashi (network magic 164, Dijkstra era) from genesis, validates it, and
optionally produces blocks there, exercising the Dijkstra rules on a live chain.

| # | Item | Done when | Status |
|---|---|---|---|
| D1 | Musashi fixtures + genesis in the repo (`src/consensus/__fixtures__/dijkstra/musashi*` from Dingo 14f789e: shelley + dijkstra genesis, header/block hex) | fixtures committed, dijkstra tests green | done (decode tests) |
| D2 | `src/config/musashi/`: network magic 164, genesis files, era starts, `dijkstra-genesis.json`, topology | config loads, epoch geometry + hard-fork history from genesis || done (`c0a5068` src/config/musashi/, magic 164) |
| D3 | Sync: instance follows Musashi from genesis; Dijkstra headers (12-field), bodies, legacy blocks, sub-tx decode+apply validate | tip tracks the network, 0 header failures | in progress (2026-12-16 smoke at `06148e8` + null-prev_hash patch: 9,711 blocks applied, tip 194,176, epoch 8, era Conway, 0 header validation/leader failures; then stalled on a separate fork/chain-selection mismatch at slot 194,424; see `docs/musashi-sync.md`) | (decoder gap fixed `3a1c6d8`: null prev_hash accepted; sync re-run pending; EB certified-closure apply `79536a2`, leios-fetch wire codec `e1e1da3`; protocol-19 socket client blocked: vendored Multiplexer isMiniProtocolNum accepts only 0..10) |
| D4 | Run: relay + (optional) producer on `.190`-style host alongside preprod/devnet (distinct port + keys) | `/metrics` tip + peers; producer schedules without forging errors | next |
| D5 | Dijkstra live exercise: blocks with sub-transactions, guards, required datums, account balance intervals; parity with Dingo on the same blocks | conformance suite + sub-tx tests green against Musashi blocks | next |
| D6 | Producer on Musashi (if keys granted): forged block adopted; full Dijkstra rule enforcement (margin floor, pledge leverage, overlap...) closed before claiming parity | forged block visible + A5 closed | after D5 |

## Phase E - After the first block (product, not blocking a pool)

- Gerolamino: TS light client / wallet, faster than WASM (not the WASM debug compare).
- API breadth only where Gravity / Mandala asks (mini-Blockfrost 115 routes, UTxO RPC, N2C LSQ).
- Mithril beyond bootstrap; governor/peer-sharing polish; docs refresh (README status).
- Midnight node support (optional sidecar, `docs/MIDNIGHT_NODE_SUPPORT.md`): research M0 done 2026-12-18 — `gerolamo midnight-sync` would write the db-sync 13.7 subset Postgres (NIGHTSYNC-style) from Gerolamo's own blocks/ledger/nonces/stake, no Ogmios/db-sync; next M1 (`src/midnight/` writer + schema lock), est. 2-3 engineer-weeks; Postgres is a sidecar deployment only, not a node backend.
- Deliberately not planned: Kupo/Mesh/MCP servers, Postgres/MySQL backends (SQLite local is the product).

## Status board

| Area | Now | Next |
|---|---|---|
| Audit | criticals 3/3 and highs 27/27 closed (`docs/AUDIT_CLOSURE.md`, 2026-12-19) | A9 handoff delivered (receiver agent offline; alt channel) |
| Perf | baseline only | B2-B4 profiling |
| Mainnet | producer live, 0 slots in 674 | C3 epoch 675 watch (Dec 20) |
| Musashi | fixtures + D2 config; D3 sync applies 9,711 blocks to tip 194,176 (epoch 8, 0 header failures) after the null-prev_hash fix; stalls on a separate fork at slot 194,424 (see `docs/musashi-sync.md`) | resolve fork/chain-selection on Musashi |
| Product | - | E |
