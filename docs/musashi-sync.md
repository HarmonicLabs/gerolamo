# Musashi live sync smoke test (Roadmap D3)

Date: 2026-12-16 (06:19–06:54 UTC). Repo `night/26-past-horizon` at `af86f1f`.
Host: `bakon@192.168.1.190`. Preprod/mainnet containers were not touched.

Setup:

- `src/` + `src/config/musashi/` synced over ssh into `~/gerolamo/node` with `tar` (excluding the local untracked `src/store/logs/`); `src/config/musashi/config.json` and `src/network/index.ts` sha256 matched the repo.
- Bun canary: `/tmp/bun-canary/bun-linux-x64/bun src/index.ts start-gerolamo --network musashi --config <cfg>`.
- Distinct ports: API/metrics `3070`, n2n config `3071` (role `data`, inbound listener off); preprod containers stayed on 3011-3014 / 3050-3051.
- Fresh data dirs under `~/gerolamo/` (`musashi-data`, `musashi-tip-data`, `musashi-inline-data`, `musashi-respun-data`), each with `dbPath`, `blockStoreDir`, `ledgerDir`.
- Logs are on the host at `~/gerolamo/<run>/run.log`.

## Reachability and result

- `leios-node.play.dev.cardano.org:3001` resolved to 8 addresses; 8/8 peers connected as handshake `version=14`.
- Peer tip advanced `1,145,929` (06:19 UTC) → `1,146,856` (06:34) → `1,147,741` (06:48) ≈ 1 slot/s. Network peer is reachable.
- ChainSync worked: `Got chain sync for peer …`, `Booting ChainSync from genesis … producer tip 1145929`, `Syncing to tip for peer …`.
- **No sync was observed**: local `tipSlot` = `0`, `blocksApplied` = `0`, `epoch` = `0` in all runs.

## Runs (each 3–5+ min; 3070 API, 3071 n2n config)

| Run | Config | Evidence | Failure |
|---|---|---|---|
| `musashi-data` (642 s) | repo `src/config/musashi` + `syncFromGenesis:true` | `Booting ChainSync from genesis for 3.131.54.190:3001… (producer tip 1145929)`; 541 `Header validation FAILED era=7 slot=43 …`; `correctProof: false, verifyOpCertValidity: true, verifyKES: true`; `/metrics`: `tipSlot:"0"`, `blocksApplied:0` | VRF fails: repo genesis is pre-respun (`shelleyGenesisHash 1944510a…`, systemStart `2026-09-07`); live chain is the respun network (`ShelleyGenesisHash a0aac062…`, systemStart `2026-12-03`) |
| `musashi-tip-data` (266 s) | repo config + `syncFromTip:true`, default `validation.workers:"auto"` | `Syncing to tip for peer 63.182.190.184:3001…`; `Got chain sync …`; `Header validation failed at slot 0 hash=: header parse failed (unsupported era?)`; 60 parse failures / 29 batch failures; `tipSlot:"0"` | Validation workers see `ExperimentalHardForksEnabled` as off, so Dijkstra (era 8) headers return `null` in `headerParser` (`blockHeaderParser.ts:372`) |
| `musashi-inline-data` (658 s) | repo config + `syncFromTip:true`, `validation.workers:0` | `Header validation FAILED era=8 slot=1147013 { correctProof:false, verifyKES:true, verifyOpCertValidity:true }` (Dijkstra 12-field header decoded); `Epoch 53 nonce taken from an external source (the local evolver had no value)`; 39 VRF failures; `tipSlot:"0"` | Epoch 53 nonce came from the unknown-network fallback `blockfrost-preprod.onchainapps.io` (preprod nonce), not Musashi |
| `musashi-respun-data` (294 s) | current book genesis overlay + `experimentalHardForksEnabled:true` (camelCase) + `syncFromGenesis:true` | `0 Header validation FAILED` (crypto passes); 133 `Header leader rule failed at slot 41 … issuer 7fcc0a0422c5… is not a registered pool`; 94 batch failures; `tipSlot:"0"` | Musashi genesis puts initial funds/stake pools in `extraConfig.{initialFunds,stakeCredentials,stakePools}`; `staking.pools` is empty and `genesisState` only reads top-level `initialFunds`/`staking` (`genesisState.ts:186-188`) → pools=0 |

## Root causes found

1. **Stale `src/config/musashi/` (pre-respun network).** Current Operations Book files (`https://book.play.dev.cardano.org/environments-pre/leios/`, fetched 2026-12-16) differ: Shelley genesis `systemStart 2026-12-03T00:00:00Z` (repo `2026-09-07T00:00:00Z`), Shelley hash `a0aac062aed85247f04533125d9863e8a1d6c919626b4c8689cde7ca9363a79b` (repo/config `1944510a4fd91415444285231058f6f6ff0f6f3ff3d0356c76c00c5a77f29567`), and all Byron/Alonzo/Conway/Dijkstra genesis files differ; topology `useLedgerAfterSlot` is `1000` (repo `151200`). The live tip (`1,145,929` slots at 06:19 UTC on 2026-12-16) matches 13 days since the Dec 3 start, not 100 days since Sep 7.
2. **Dijkstra header decode disabled in validation workers.** `src/config/musashi/config.json:16` has `"ExperimentalHardForksEnabled": true`, but `src/config/settings.ts:84` reads key `experimentalHardForksEnabled`; local probe with `loadConfig({network:"musashi"})` printed `settings.experimentalHardForks = null`, `experimentalHardForksEnabled = false`. `ConsensusOrchestratooor.ts:1888-1893` does not pass the key in worker `config`, so `applyExperimentalFromConfig(job.config)` at `validationJob.ts:152` stays false and `blockHeaderParser.ts:370-372` rejects era 8. With `workers:0` the 12-field Dijkstra header decoded (`era=8 slot=1147013`).
3. **Unknown-network nonce fallback is preprod.** `defaultOnchainappsBase("musashi",164)` returns `https://blockfrost-preprod.onchainapps.io` (`blockFrostFetchEra.ts:11-14`); from-tip has no local evolver yet, so epoch 53 VRF is checked against a preprod nonce and `correctProof=false`.
4. **Musashi `extraConfig` genesis injection is not loaded.** Local probe of `buildGenesisLedgerState` with the current book Shelley/Alonzo genesis (Alonzo `extraConfig.costModels` removed to pass the existing check) yields `{startEra:6, utxos:0, pools:0, accounts:0}`; the injected `extraConfig.stakePools.data` (`7fcc0a…`) and `initialFunds.data` are ignored. That is why the first block at slot 41 fails the leader rule after its VRF/KES/opcert checks pass. In the LMDB path, `genesisState.ts:191` also throws on the current Alonzo `extraConfig.costModels` (`alonzoInjectCostModels is not supported`).

D3 status: **blocked, not done** — peer reachable and ChainSync streams headers, but no block applies; first blockers are the stale config/genesis and the unloaded `extraConfig` injection, with the worker flag and nonce fallback as the next blockers.
