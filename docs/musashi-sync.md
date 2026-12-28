# Musashi live sync smoke test (Roadmap D3)

Date: 2026-12-16 (06:19–06:54 UTC smoke; 16:07–16:16 UTC re-run). Repo `night/26-past-horizon` at `1abf0c1` (smoke at `af86f1f`).
Host: `bakon@192.168.1.190`. Preprod/mainnet containers were not touched.

Setup:

- `src/` + `src/config/musashi/` synced over ssh into `~/gerolamo/node` with `tar` (excluding the local untracked `src/store/logs/`); `src/config/musashi/config.json` and `src/network/index.ts` sha256 matched the repo.
- Bun canary: `/tmp/bun-canary/bun-linux-x64/bun src/index.ts start-gerolamo --network musashi --config <cfg>`.
- Distinct ports: API/metrics `3070`, n2n config `3071` (role `data`, inbound listener off); preprod containers stayed on 3011-3014 / 3050-3051.
- Fresh data dirs under `~/gerolamo/` (`musashi-data`, `musashi-tip-data`, `musashi-inline-data`, `musashi-respun-data`), each with `dbPath`, `blockStoreDir`, `ledgerDir`.
- Logs are on the host at `~/gerolamo/<run>/run.log`.
- Re-run (16:05 UTC): `src/` re-synced over ssh into `~/gerolamo/node` at HEAD `1abf0c1` (`src/config/musashi/config.json` sha256 `67ef048e…` matches the repo); fresh dirs `~/gerolamo/musashi-run/{repo,book}`; API `3070`/`3072`, n2n `3071`/`3073`, role `relay`, `syncFromGenesis:true`, `experimentalHardForksEnabled:true`; logs `~/gerolamo/musashi-run/<run>/run.log`.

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

## Re-run 2026-12-16 16:07–16:16 UTC (HEAD `1abf0c1`)

Two fresh data dirs on `bakon@192.168.1.190`, role `relay`, `syncFromGenesis:true`, `experimentalHardForksEnabled:true` (camelCase), n2n enabled, workers auto. Both dialled the topology bootstrap peer, connected as hot primary/verifier and streamed headers from the origin; both were SIGTERM stopped cleanly (`Shutdown complete`).

| Run | Config | Peer producer tip | `/metrics` | Result |
|---|---|---|---|---|
| `musashi-run/repo` (API 3070, n2n 3071, 16:07:39–16:16:52 UTC ≈ 9 min) | repo `src/config/musashi` genesis + topology (Shelley hash `1944510a…`, systemStart `2026-09-07`, ledger peers after slot 151200) | 1,181,256 (16:07:40) → 1,181,737 (16:15:55); 58 ChainSync boots | `tipSlot:"0"`, `epoch:0`, `era:null`, `sync.blocksApplied:0`, `utxoCount:0`, `genesisUtxos:0`, peers cold 9 / hot 0, `uptimeSec:509` | 451 `Header validation FAILED`; 226 `Header validation failed at slot`; all `correctProof: false` (era=7). Stale-genesis VRF failure. |
| `musashi-run/book` (API 3072, n2n 3073, 16:10:05–16:16:52 UTC ≈ 7 min) | current Operations Book genesis/topology `~/gerolamo/musashi-book` (Shelley hash `a0aac062…`, systemStart `2026-12-03`, ledger peers after slot 1000) | 1,181,333 (16:10:05) → 1,181,737 (16:15:51); 46 ChainSync boots | `tipSlot:"0"`, `epoch:0`, `era:null`, `sync.blocksApplied:0`, `utxoCount:0`, `genesisUtxos:0`, peers cold 9 / hot 0, `uptimeSec:363` | **0 `Header validation FAILED`** (Dijkstra KES/VRF/opcert crypto passes); 192 `Header leader rule failed` → no block applies. Genesis-injection gap. |

Repo log excerpts (`~/gerolamo/musashi-run/repo/run.log`):

```text
[INFO ][Wed, 16 Dec 2026 16:07:39 GMT]: Genesis UTxOs: 0 (0 funded address(es), 0 AVVM) — 0 added, 0 present, 0 already spent on chain (tip slot 0)
[INFO ][Wed, 16 Dec 2026 16:07:39 GMT]: Node role: relay (inbound N2N on 127.0.0.1:3071)
[INFO ][Wed, 16 Dec 2026 16:07:39 GMT]: ValidationPool: 8 header-validation worker(s)
[INFO ][Wed, 16 Dec 2026 16:07:40 GMT]: Booting ChainSync from genesis for 34.251.133.12:3001:1797437259 (producer read-pointer stays at origin; producer tip 1181256)
[INFO ][Wed, 16 Dec 2026 16:07:40 GMT]: Hot peer syncing 34.251.133.12:3001 (primary)
[INFO ][Wed, 16 Dec 2026 16:07:41 GMT]: Header validation FAILED era=7 slot=43 {
  issuerHex: "582042228f56789c3963be5b94b7c07c1a470867afd27025838431e8b86d819fcbe0",
  correctProof: false,
  verifyLeaderStake: true,
  verifyOpCertValidity: true,
  verifyKES: true,
  passed: false,
}
```

Book log excerpts (`~/gerolamo/musashi-run/book/run.log`):

```text
[INFO ][Wed, 16 Dec 2026 16:10:05 GMT]: Topology /home/bakon/gerolamo/musashi-book/topology.json: 1 local root group(s), 0 public root(s), 1 bootstrap peer(s), ledger peers after slot 1000, peer snapshot /home/bakon/gerolamo/musashi-book/peer-snapshot.json
[INFO ][Wed, 16 Dec 2026 16:10:05 GMT]: ValidationPool: 8 header-validation worker(s)
[INFO ][Wed, 16 Dec 2026 16:10:05 GMT]: Booting ChainSync from genesis for 3.131.54.190:3001:1797437405 (producer read-pointer stays at origin; producer tip 1181333)
[INFO ][Wed, 16 Dec 2026 16:10:05 GMT]: Hot peer syncing 3.131.54.190:3001 (primary)
[ERROR][Wed, 16 Dec 2026 16:10:07 GMT]: Malicious peer 34.251.133.12:3001:1797437405: Header leader rule failed at slot 41 hash=36e11924661020acc39f0314b8e2e9d8e51a9e921f1395dbfeb2b211a31fa585: issuer 7fcc0a0422c5… is not a registered pool
```

The book overlay has both `ExperimentalHardForksEnabled` and `experimentalHardForksEnabled`; with workers auto the 12-field Dijkstra header decoded and passed KES/VRF/opcert (`0` validation failures), so the worker flag issue is config-only when the camelCase key is set. The genesis-staking injection stays a code gap: the SQLite seed inserts only Byron UTxOs (`Genesis UTxOs: 0`), `LeaderChecker` reads `pool_params` (empty), and `genesisState.ts` reads only top-level `initialFunds`/`staking`, while Musashi puts funds/pools/credentials under `extraConfig` (the LMDB path also throws on Alonzo `extraConfig.costModels`).

D3 status: **blocked, not done** (re-run confirmed 16:16 UTC at HEAD `1abf0c1`) — peer reachable and ChainSync streams headers, but no block applies; first blockers are the stale config/genesis and the unloaded `extraConfig` injection, with the worker flag and nonce fallback as the next blockers.

## Re-run 2026-12-16 21:54–21:58 UTC (HEAD `ed9cd73`)

Host `bakon@192.168.1.190` was offline (`No route to host`); VM 113 (`gerolamo-preprod`) had rebooted and taken DHCP IP **192.168.1.182**. Run moved there: `src/` + configs synced (sha256 `config.json` `4b0f96ba…`, `shelley-genesis.json` `37a396d6…` match repo), bun 1.4.5 copied to `~/.bun/bin/bun`, fresh dir `~/gerolamo/musashi-run2` (API 3074, n2n 3075, role `relay`, `syncFromGenesis:true`, `experimentalHardForksEnabled:true` + `ExperimentalHardForksEnabled:true`).

- Genesis load: `Genesis extraConfig: 2 initial fund(s), 1 pool(s), 1 account(s) seeded`; `/metrics` `utxoCount: 2`, `tipSlot:"0"`, `epoch:0`, `era:null`, `blocksApplied:0` after 257 s uptime. Peer tip 1,201,979; 6 hot peers, 8 connected.
- **No header validation failures** (`Header validation FAILED` = 0, `Header validation failed` = 0, `is not a registered pool` = 0); the leader rule now reports `no stake snapshot for epoch 0; leader threshold not checked` (21 reports) instead of rejecting the issuer.
- **Next failure**: the first block (slot 41, hash `36e11924…`) halts the sync — `SYNC HALTED: Block body validation failed at slot 41 … undecodable by our ledger library: invalid cbor for ConwayHeaderBody` (`~/gerolamo/node/logs/failed-block-41.hex`). Cause: the genesis block's Conway header body has `prev_hash = null` (CBOR simple null) and `cardano-ledger-ts` `ConwayHeaderBody.fromCborObj` only accepts `CborBytes` or `undefined` for `prevHash` (its own `toCborObj` encodes absent prevHash as `CborSimple(null)`), so `MultiEraBlock.fromCbor` throws. Header/body hashes and peer agreement passed; the block bytes are real.
- Relay stopped cleanly (`Shutdown complete`).

D3 status: **still blocked** at HEAD `ed9cd73` (measured 21:54–21:58 UTC) — stale genesis and `extraConfig` injection are fixed (2 UTxOs, 1 pool, 1 account seeded; 0 crypto/leader failures), but no block applies because the first block's Conway header body with null `prev_hash` cannot be decoded by the bundled `cardano-ledger-ts`.

## Re-run 2026-12-16 22:49:28-23:08:39 UTC (HEAD `06148e8` + null-prev patch)

Host `bakon@192.168.1.182`; fresh dir `~/gerolamo/musashi-run3` (API `3076`, n2n `3077`, role `relay`, `syncFromGenesis:true`, both `ExperimentalHardForksEnabled` and `experimentalHardForksEnabled`). `src/`, `patches/`, `package.json` and `bun.lock` were synced into `~/gerolamo/node`; `~/.bun/bin/bun install --ignore-scripts` reapplied the new patch and printed the patched `ConwayHeaderBody` lines (`_isNullPrevHash`). Log: `~/gerolamo/musashi-run3/run.log`.

- Genesis: `Genesis extraConfig: 2 initial fund(s), 1 pool(s), 1 account(s) seeded`; `Full validation` strict.
- The saved slot-41 block (`musashi-block-41.hex`, header hash `36e11924661020acc39f0314b8e2e9d8e51a9e921f1395dbfeb2b211a31fa585`, blockNo 0) now decodes: its Conway header body maps CBOR null `prev_hash` to `undefined`. The unit test `src/consensus/blockHeaderParser.nullPrev.test.ts` covers the saved bytes through `blockParser`.
- Header failures: `Header validation FAILED = 0`, `Header validation failed = 0`, `Header leader rule failed = 0`; `Block body validation failed = 0`, `SYNC HALTED = 0`, `invalid cbor for ConwayHeaderBody = 0`.
- Measured at 570 s uptime (`/metrics`): `tipSlot:"194176"`, `sync.blocksApplied:9711`, `epoch:8`, `era:7` (`Conway`), `utxoCount:11032`, `sync.halted:null`, `sync.bodyValidation:"strict"`, `sync.pendingHeaders:17`; `Full validation` note. Peers hot 6 (later 4), peerTipSlot `1,205,794` (log handshake producer tip `1,205,351`).
- Epochs 0..8 began; epoch 0 snapshot was 1 pool / 900,000,000 lovelace active, epoch 8 was 24 pools / 51,356,966,660,360 lovelace active. Node was SIGTERM stopped at 23:08:39 UTC (`Shutdown complete`).
- Separate follow-on stall: from 22:54:53 UTC the primary `54.171.221.226:3001` repeatedly sent header at slot `194424` with parent `70632ec964ae…` that does not chain onto the local tip `83945f0bbe93…` (`1280` restart loops, so the tip stayed at 194,176). Verifier peers agree at slot `239497` and report tips `277k-278k`; `/metrics.sync` has no `chainSelection` field (default `legacy` chain selection, not Praos fork choice). This is a separate fork/chain-selection issue, not a header-check or decoder failure.
- Supplementary `--chain-selection praos` run (`musashi-run4`, API `3078`, n2n `3079`, 23:15:26-23:25:36 UTC, fresh dir) also stopped around slot `194020` (`9,702` blocks applied, epoch 8, era Conway, 0 header failures; `chainSelection.mode:"praos"`, `switches:0`, `extendsPromoted:0`, `decisions:934`) with the same primary header at slot `194424` (parent `70632ec964ae…` != our tip `83945f0bbe93…`); it did not get past the fork.

D3 status: **slot-41 blocker fixed, still not at network tip** (measured 22:58 UTC at HEAD `06148e8` + patch) — sync applies blocks from genesis through epoch 8 (tip slot 194,176, 9,711 blocks applied, era Conway, 0 header validation/leader failures), then stalls on the separate primary-chain fork mismatch at slot 194,424.

## Re-run 2026-12-17 20:30:25-20:33:58 UTC (HEAD `bf29d60`, Dijkstra header-hash fix)

Host `bakon@192.168.1.190` (back at .190); fresh dir `~/gerolamo/musashi-run5` (API `3080`, n2n `3081`, role `relay`, `syncFromGenesis:true`, both `ExperimentalHardForksEnabled` and `experimentalHardForksEnabled`). Repo `src/`, `patches/`, `package.json`, `bun.lock`, `vendor/`, `tsconfig.json` synced into `~/gerolamo/node`; md5 of `src/consensus/blockHeaderParser.ts` (`dfb0dc1d...`) and `src/storage/volatileStore.ts` (`2229a8f4...`) match the repo at HEAD. Log: `~/gerolamo/musashi-run5/run.log`.

- Genesis load: `Genesis extraConfig: 2 initial fund(s), 1 pool(s), 1 account(s) seeded`; `Full validation` strict.
- Header validation/leader failures: `Header validation FAILED = 0`, `Header validation failed = 0`, `Header leader rule failed = 0`, `does not chain = 0`; no repeated slot-194,424 header restart.
- The chain advanced past the old stall point: measured at uptime 394 s, `/metrics`: `tipSlot:"194240"`, `sync.blocksApplied:9733`, `epoch:8`, `era:7` (Conway), `utxoCount:11032`, `sync.bodyValidation:"strict"`, 4-6 hot peers; peer tips 1,283,783 at 20:36 UTC. Previous run stopped at tip 194,176 / 9,711 blocks.
- At 20:33:58 UTC the node reached the protocol-12 adoption at epoch 9 (`Dijkstra begins at epoch 9 (ledger (protocol 12 adopted at epoch 9))`, `Epoch 9 begins: stake snapshot taken (47 pools, 73418938863381 lovelace active)`) and then halted on the first Dijkstra block body:
  `SYNC HALTED: Block body validation failed at slot 194519 hash=b34543abbf698375871b97b6cb78e79f7b99ca5cb0ce5faaaf745c23f09e513c (strict; undecodable by our ledger library: Invalid CBOR format for "DijkstraCertPoolRegistration: invalid bls_key")`. Offending block saved at `~/gerolamo/node/logs/failed-block-194519.hex` (6,880 bytes). Headers and chain linkage up to that block were accepted; the failure is ledger body decoding, not header identity.
- Relay SIGTERM stopped at 20:39:59 UTC (`Shutdown complete`), ports 3080/3081 free.

D3 status: **slot-194,424 fork stall resolved, still not at network tip** (measured 2026-12-17 20:30-20:34 UTC at HEAD `bf29d60`) — the Dijkstra header-hash fix lets the chain pass the old fork (tip 194,240 / 9,733 blocks, 0 header failures, no parent-mismatch restarts) and reach the Conway->Dijkstra boundary at epoch 9, where it now halts on an unrelated decoder gap: the ledger library cannot decode `DijkstraCertPoolRegistration` (`invalid bls_key`) in block 194,519.

## Re-run 2026-12-17 23:09:52-23:14:44 UTC (HEAD `ab6876e` + Dijkstra pool BLS key patch)

Host `bakon@192.168.1.190`; fresh dir `~/gerolamo/musashi-run6` (API `3090`, n2n `3091`, role `relay`, `syncFromGenesis:true`, both `ExperimentalHardForksEnabled` and `experimentalHardForksEnabled`). Repo `src/`, `patches/`, `package.json`, `bun.lock`, `vendor/`, `tsconfig.json` synced into `~/gerolamo/node`; `~/.bun/bin/bun install --ignore-scripts` reapplied the extended patch (installed `DijkstraCertificates.js` and the patch file both contain the 192/96 sizes). Fixture `src/consensus/__fixtures__/dijkstra/musashi-block-194519.hex` sha256 `f4b6fc0639cc2830e985dc7dbce76026aab8da0604cee30005f605e88e0af812`. Log: `~/gerolamo/musashi-run6/run.log`.

- Verified from the saved block: `DijkstraCertPoolRegistration.blsKey` is `[bytes(192), bytes(96)]` (both pool registrations in the block), not `[bytes(64), bytes(80)]` — `[64, 80]` is the header's `vrf_result`. This matches cardano-base `BLS12381MinSigDSIGN`: verification key = uncompressed G2 `SerializedPointSize Curve2` = 192, possession proof = uncompressed G1 `SerializedPointSize Curve1` = 96; the CDDL's 96/48 are the compressed point sizes. The patched decoder accepts both the ledger's [192, 96] and the CDDL/compressed [96, 48].
- Sync passed slot 194,519: `Body rule report at slot 194519: tx[0]: POOL BLS proof-of-possession not verified yet (bug 428) | tx[1]: ...` (warning only; `invalid bls_key = 0`), then Dijkstra bodies at slots 194,569 / 194,583 / 194,677 / 194,726. It halted at slot 194,900 on the next unrelated rule: `PoolMarginTooLow: pool 56502e90973b… margin 0/1 is below minPoolMargin 3/200` with epoch-9 protocol params (block saved at `~/gerolamo/node/logs/failed-block-194900.hex`, hash `c79c9112446dd8c06ff96425179c9f8fc7c1048b6e7ad230475a7e303eee0c0d`).
- Counts over the run: `Header validation FAILED = 0`, `Header validation failed = 0`, `Header leader rule failed = 0`, `invalid bls_key = 0`, `SYNC HALTED = 1`; `/metrics` at 288 s: `blocksApplied:9752`, `tipSlot:"194377"`, `epoch:8`, `era:7` (Conway), strict full validation, 8 validation workers, hot peers connected (peer tips ~220k-236k). SIGTERM stopped at 23:14:44 UTC (`Shutdown complete`); ports 3090/3091 free.
- Unit coverage: `src/consensus/dijkstra/poolCertBls.test.ts` decodes the saved block via `MultiEraBlock.fromCbor` and asserts both pool registrations expose 192-byte public key + 96-byte possession proof.

D3 status: **194,519 BLS decoder blocker fixed, still not at network tip** (measured 2026-12-17 23:09-23:15 UTC at HEAD `ab6876e` + patch) — epoch 9 Dijkstra bodies decode past 194,519 through 194,726; the next blocker is the pool-margin floor rule at slot 194,900 (`PoolMarginTooLow`, margin 0/1 vs minPoolMargin 3/200).

## Re-run 2026-12-17 23:31:05-23:42:05 UTC (HEAD `835003e` + pool-margin certificate fix)

Host `bakon@192.168.1.190`; fresh dir `~/gerolamo/musashi-run7` (API `3090`, n2n `3091`, role `relay`, `syncFromGenesis:true`, both `ExperimentalHardForksEnabled` and `experimentalHardForksEnabled`). Repo `src/` synced into `~/gerolamo/node`; `dijkstraRules.ts` sha256 `996415a4f48142ff9331227db593c220e0f711d08c948892697696be72f88703` matches the repo. Fixture `src/consensus/__fixtures__/dijkstra/musashi-block-194900.hex` is the saved failed block (hash `c79c9112446dd8c06ff96425179c9f8fc7c1048b6e7ad230475a7e303eee0c0d`, tx[0] pool cert `56502e90973b…` margin `0/1`). Log: `~/gerolamo/musashi-run7/run.log`.

- Root cause: cardano-ledger's Dijkstra/PV12 CIP-23 implementation (cardano-ledger #6197) accepts pool registration and re-registration certificates with `margin < minPoolMargin` (and `cost < minPoolCost`); it clamps the effective margin to `max(declared, minPoolMargin)` during reward calculation instead of rejecting in CERTS. Dingo's `checkPoolMarginFloor` is an operator-configured basis-point floor (`config.MinPoolMargin`, default 0), not the protocol parameter. Our A5 rule had applied the protocol `min_pool_margin` as a CERTS failure.
- Fix: removed the `PoolMarginTooLow` certificate failure and its `minPoolMargin`/`isValid` wiring; rewards already apply the `max(declared, minPoolMargin)` clamp (`src/consensus/rewards.ts`). A5 tests now assert below-floor acceptance and replay the saved block 194,900 cert (`margin 0/1` with `minPoolMargin 3/200`).
- Sync passed slot 194,900 (`Body rule report at slot 194900: tx[0]: POOL BLS proof-of-possession not verified yet (bug 428)`; no `PoolMarginTooLow`), continued through Dijkstra bodies at 194,925 / 195,108 / 195,459 / 195,720 / 196,630 / 197,242 / 197,406 / 197,574 / 197,992 / 198,270 / 198,463 / 199,075, and halted at slot 201,226 on the next unrelated rule: `tx[0]: missing vkey witness for 1 key(s): 85fa8716763b…` (hash `ca2c2b0e0f5dde753b8756208a8880f2ae7043dcec9f70b4d16279ee3a288c6e`).
- Measured at `/metrics` before stop: `tipSlot:"200115"`, `sync.blocksApplied:10047`, `epoch:9`, `era:8` (Dijkstra), `utxoCount:11032`, strict full validation, 8 validation workers, hot peers 6; `Header validation FAILED = 0`, `Header validation failed = 0`, `Header leader rule failed = 0`, `invalid bls_key = 0`, `PoolMarginTooLow = 0`, `SYNC HALTED = 1`. SIGTERM stopped at 23:42:05 UTC (`Shutdown complete`); ports 3090/3091 free.
- Unit coverage: `src/consensus/rules/dijkstraAuditHigh.test.ts` decodes `musashi-block-194900.hex`, checks pool `56502e…` margin `0/1`, and asserts no `PoolMarginTooLow` under `min_pool_margin` `3/200`.

D3 status: **slot-194,900 pool-margin false positive fixed, still not at network tip** (measured 2026-12-17 23:31-23:42 UTC at HEAD `835003e` + fix) — sync now applies Dijkstra blocks from epoch 9 through slot 200,115 (10,047 blocks, era Dijkstra) and halts at slot 201,226 on a missing vkey witness (`85fa8716763b…`).

## Re-run 2026-12-18 00:57:40-01:14:01 UTC (HEAD `75a02f3`, Dijkstra pool owner-witness fix)

Host `bakon@192.168.1.190`; fresh dir `~/gerolamo/musashi-run8` (API `3090`, n2n `3091`, role `relay`, `syncFromGenesis:true`, both `ExperimentalHardForksEnabled` and `experimentalHardForksEnabled`, peer from `src/config/musashi/topology.json`). Repo `src/`, `package.json`, `bun.lock`, `tsconfig.json`, `vendor/`, `patches/` synced into `~/gerolamo/node`. Log: `~/gerolamo/musashi-run8/run.log`; metrics snapshot `~/gerolamo/musashi-run8/metrics.json`.

- Sync timeline: epoch 9 / Dijkstra boundary reached at 01:08:56 UTC; passed slot 201,226 with `missing vkey witness = 0` (`Body rule report` only `POOL BLS proof-of-possession not verified yet (bug 428)` warnings through slot 199,075), then continued through epoch 10.
- Final `/metrics` at 01:13:46 UTC (uptime 966 s): `tipSlot:"219741"`, `sync.blocksApplied:10902`, `epoch:10`, `era:8` (Dijkstra), `utxoCount:11034`, `sync.halted:null`, `sync.bodyValidation:"strict"`, 8 validation workers, 7 hot peers (peer tip 1,300,397), `peerTipSlot:"1300397"`.
- Counts over the run: `Header validation FAILED = 0`, `Header validation failed = 0`, `Header leader rule failed = 0`, `invalid bls_key = 0`, `PoolMarginTooLow = 0`, `missing vkey witness = 0`, `SYNC HALTED = 0`.
- Run window was extended past 5-8 min because the first epochs were slow (at 468 s tip was only 95,942 / epoch 4; it passed 201,226 and reached 211,654 by 686 s). No blocker observed through tip 219,741 (still advancing when stopped). Non-blocking observations: 1,175 `MiniBF block ... not decodable: cbor: read past end` warnings for Dijkstra blocks (forward-index/MiniBF path, sync continued), plus occasional keepalive timeouts and primary ChainSync restarts ("headers past our tip ... do not chain").
- SIGTERM stopped at 01:14:01 UTC (`Shutdown complete`); ports 3090/3091 free.

D3 status: **slot-201,226 owner-witness false positive fixed, still not at network tip** (measured 2026-12-18 00:57-01:14 UTC at HEAD `75a02f3`) — sync passed 201,226 and reached tip 219,741 / epoch 10 / era Dijkstra (10,902 blocks, 0 validation failures, no halt); no next sync blocker observed in this run, though non-blocking MiniBF block-decode warnings appear for Dijkstra blocks.

## Re-run 2026-12-18 07:11:40-07:53:39 UTC (HEAD `0c72d90`, longer window past epoch 10)

Host `bakon@192.168.1.190`; fresh dir `~/gerolamo/musashi-run9` (API `3100`, n2n `3101`, role `relay`, `syncFromGenesis:true`, both `ExperimentalHardForksEnabled` and `experimentalHardForksEnabled`, peer from `src/config/musashi/topology.json`). Repo `src/`, `package.json`, `bun.lock`, `tsconfig.json`, `vendor/`, `patches/` synced into `~/gerolamo/node`. Log: `~/gerolamo/musashi-run9/run.log`; metrics snapshot `~/gerolamo/musashi-run9/metrics-final.json`.

- Sync timeline (~42 min window, 8 validation workers, strict body validation): epoch 10 at 07:25:14 UTC; epoch 11 at 07:36:35 UTC; `Epoch 12 begins` logged at 07:36:55 UTC; halted on the epoch-12 block at 07:36:56 UTC. Passed the previous run's tip 219,741 and continued through epoch 10 into epoch 11.
- Final `/metrics` at 07:53:19 UTC (uptime 2499 s): `tipSlot:"258796"`, `sync.blocksApplied:12505`, `epoch:11`, `era:8` (Dijkstra), `sync.halted` at slot `259281`, `sync.bodyValidation:"strict"`; latest applied block `258796` hash `4c430d0875acc07963e9c0b5557f261a0c624469f3c46d82597fbd61f1883c0b`.
- New blocker: strict body validation failed at slot 259,281 (hash `abd83aa833e5d584bba49dd8b0b846be39ccff53f2bc6209a1c5e23ab7c7548d`, era 8, 68 tx, params=epoch 12): `tx[10]: spends 1 input(s) not in the UTxO set: 52d502fa481ec653761707d334078a0f758f13f5c4e51729f9fff09ae644b9d8:0`. Offending block saved at `~/gerolamo/node/logs/failed-block-259281.hex` (178,744 bytes, sha256 `307caac026243b4c8626e91e8a38bef912dd7cc342900e568ce3b31837bca8a0`).
- Counts over the run: `Header validation FAILED = 0`, `Header validation failed = 0`, `Header leader rule failed = 0`, `invalid bls_key = 0`, `PoolMarginTooLow = 0`, `missing vkey witness = 0`, `SYNC HALTED = 1`, body-validation failure events = 1. Non-blocking: 2,778 `MiniBF block ... not decodable: cbor: read past end` warnings, 13 `Epoch 12 nonce not derivable yet` warnings, occasional keepalive timeouts and primary failover.
- SIGTERM stopped at 07:53:39 UTC (`Shutdown complete`); ports 3100/3101 free.

D3 status: **passed epoch 10, halted at the epoch-12 boundary on a missing UTxO input** (measured 2026-12-18 07:11-07:53 UTC at HEAD `0c72d90`) — sync reached applied tip 258,796 / epoch 11 / era Dijkstra (12,505 blocks, 0 header failures) and halted at block 259,281 (`tx[10]` spends missing input `52d502fa…:0`, saved at `~/gerolamo/node/logs/failed-block-259281.hex`); still not at network tip.

### Trace of the 259,281 missing UTxO (2026-12-18, HEAD 88daad3)

- Root cause: **Leios CIP-0164 certified Endorser Block (EB) closure output**, not a top-level or sub-tx output. All 68 txs in 259,281 have no key 23 (sub-tx) body; `52d502fa481e` byte-search over immutable + volatile blocks = 0 hits; 41 of 68 inputs come from earlier RB outputs, 26 from same-block txs, only `tx[10]`'s is unaccounted for.
- Evidence: the only certified block in chain is slot 259,272 (`7cf9ed50…`, body 0 txs, `leiosCertificate`), whose parent RB 259,245 announced EB `eb3894af44854c5d…`/704 bytes; 259,281 is the next RB and immediately spends that EB closure's output.
- Gap: `src/consensus/BlockApplication.ts:49` reads `getShelleyTxBodies` (RB `transactionBodies`) only; no `leiosCertificate`/EB-closure branch, so EB closure outputs never reach `src/db.ts:2444-2455` (`upsertUtxoRow`).
- Not fixed; needs Leios EB closure decoding + application in BlockApplication (next Musashi/Leios scope item).
