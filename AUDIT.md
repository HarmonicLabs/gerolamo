# Gerolamo audit vs Dingo and the Cardano specs (2026-12-14)

Method: 8 read-only subagent slices (parallel), evidence file:line in Gerolamo (`night/26-past-horizon`, 6624ad4 + b74329c), Dingo (`gerolamo-wt/ref-dingo`, 14f789e) and the specs in `cardano-docs/` (cardano-ledger.txt, shelley-ledger.txt, network-spec.pdf). Full evidence JSON per slice is in the delegation transcripts under `~/.hermes/profiles/don-gerolamo-dev/cache/delegation/live/deleg_5e86eefe/task-0..7.log` and `deleg_fa9e853f/task-0.log`.

Three slices completed clean; five hit HTTP 429 mid-run but returned their full JSON. Verdicts below are the children's, not re-verified line by line here.

## Headline

- Core Praos/TPraos consensus, Conway ledger rules (large majority), N2C LSQ in LMDB mode and the happy-path N2N encodings are in place and match cardano-node behaviour.
- **Dijkstra: partially ready, not Dingo parity.** Core plumbing exists (era trigger/protocol 12, gated header/block decode, mempool parse, direct deposits, batch apply, pparams/genesis, LSQ, 46 targeted tests), but two **critical** validation gaps and several high ones remain.
- **Two high findings were fixed during the audit** (commits below).

## Fixed during the audit

| Finding | Fix |
|---|---|
| Slice 5: strictDatum stopgap bypass - a finished definite container did not decrement its parent and an indefinite map counted only scalars, so `82bf008101ffd81844d8024101` (wide-head tag 2 inline datum after an indefinite map) returned null | `src/mempool/strictDatum.ts` done() unwinds until a parent counts the completed container; regression test with the audit hex; commit b74329c |
| Slice 7: live mainnet producer ran with the default `chainSelection: legacy` (quorum-vote), not Praos - the unit never passed the flag | `ops/gerolamo-producer-src.service` + `/etc/systemd/system` on .180 now pass `--chain-selection praos`; live log: "Chain selection: ouroboros-consensus Praos (candidate fragments, k=2160)"; commit b74329c |

## Slice verdicts and top gaps

### 1. Hard Fork Combinator (slice 1)
Has: era table incl. Dijkstra, ERA_TRIGGER_MAJOR [0,2,3,4,5,7,9,12], test triggers, era starts from the block store, era summaries/GetInterpreter byte-match test, rollback of era starts, per-boundary effects (Byron->Shelley genesis, Shelley->Allegra AVVM, Babbage->Conway pointer-stake drop, era-genesis pparam merges).
Gaps: **high** - no era-order enforcement at block admission (Dingo CheckEraOrder); **high** - Dijkstra gating inconsistent (only the ChainSync header switch checks experimentalHardForksEnabled; rules, BlockFetch identity, bodyHash, BlockApplication, pparam merge do not); **medium** - no per-era TranslateEra ledger-state translation (isolated effects only); Test*HardForkAtEpoch honoured for eras <= reachable without the switch (Dingo gates all); era-boundary resolution assumptions; static LAST_REACHABLE_ERA=6 coexists with runtime lastReachableEra().

### 2. Dijkstra readiness vs Dingo (slice 2, completed re-dispatch) - VERDICT: partially ready
**Critical:** (a) SUBLEDGER incomplete for sub-transactions - child scripts/Plutus, child required datums, child metadata binding; phase-2 runs only when the top-level tx has redeemers (dijkstraRules.ts:26,254; txRules.ts:151; blockRulesPure.ts:608) vs Dingo dijkstra_required_datum_test.go / dijkstra_child_metadata_test.go / dijkstra_plutus_v4_context_test.go; (b) a declared-invalid (is_valid=false) Dijkstra tx skips always-run phase-1 rules except collateral (blockRulesPure.ts:505-511) vs Dingo dijkstra_validity_scoping_test.go.
**High:** direct-deposit registration ordering across sub-tx levels; account-balance interval threading per level (all children checked against batch-start state); governance validation for sub-txs uses top-level bodies only; pool margin floor (CIP-23) missing (report-only); max pledge leverage encode-only, no enforcement/reward cap; collateral-return pointer address not rejected; spend/reference overlap rules for Plutus V3/V4 absent.
**Medium:** legacy Musashi Dijkstra block decode missing; bootstrap chain-code length era gate (Conway over-strict); batch explorer index offsets; no cross-path parity tests (mempool/live/replay/rollback).

### 3. Ledger rules conformance (slice 3, completed)
**High:** classic Shelley-Babbage PPUP update rules missing (no genesis-delegate witnesses/quorum - a tx can satisfy the quorum, pparam_proposals recorded unvalidated); BBODY block_body_size vs actual body unchecked for Shelley-Conway; maxBlockHeaderSize unenforced; MIR certificate rules missing.
**Medium:** allowedLanguages (inline-datum V1/V2, Conway-features-with-V1/V2) absent; script_data_hash integrity incomplete; withdrawals/treasury/reward-balance rules report-only unless store exact (WITHDRAWALS_STRICT=false, TREASURY_VALUE_STRICT=false); governance verdicts silently skipped on decode errors or non-strict/tip-sync; malformed proposal checks incomplete (pparam key 14, CDDL domains, committee quorum); bootstrap collateral accepted; leader sigma / opcert over-increment report-only on non-exact stores.
**Low:** V1/V2 unit-result not checked; aux-data script well-formedness and metadata UTF-8/depth omitted.

### 4. N2N protocol conformance (slice 4)
Happy-path CBOR/mux/tx-reply bytes match the spec. **Medium:** handshake responder hardcodes initiatorOnlyDiffusion + peerSharing=true; query mode unsupported; no ChainSync state timeouts/65535 limit; BlockFetch range cap 256 -> MsgNoBlocks for Dingo-like ranges; TxSubmission era index discarded on receive and re-stamped from wall-clock era, 10-unacked cap unenforced; KeepAlive no in-flight gating/cookie match; PeerSharing advertised regardless of role; invalid-state messages ignored instead of aborting; no 30 s N2N SDU timeout / per-state size limits.
**Low:** refusal reasons all VersionMismatch; outbound version table 7..14 (no 15); simultaneous-open; client 12 s connect timeout; FindIntersect unbounded points; blank MsgNoBlocks after StartBatch; serial BlockFetch; no TxSubmission state machine.

### 5. Mempool and tx validation (slice 5, completed)
**High:** strictDatum bypass (fixed); fail-open path - mempool init failure or `mempool.validate:false` admits/stores/forges unvalidated transactions (network/index.ts:331-334, N2NTxSubmissionHost.ts:117-130, LocalTxSubmitHost.ts:100-103, BlockProducer.ts:636-656).
**Medium:** DRep-delegated withdrawal rule not enforced at admission; treasury value report-only at admission; Dijkstra sub-tx ExUnits and ref-scripts undercounted in mempool measure/capacity; snapshotForBlock dependency check ignores sub-tx inputs/hashes; GOV check admission-only (not re-run on revalidation); phase-2 verdict cached across revalidation/slot.
**Low:** no idempotent dedupe; over-strict invalid-tx body checks; stopgap scans whole tx (over-reject on non-datum encodings) and skips tag-24 indefinite payloads; no TTL/eviction.

### 6. Storage (slice 6)
**Critical:** chunkStore parseIndex/readBlockBytes/tip accept torn-tail entries (duplicate/zero/orphan) - the incident root cause is unchanged, only the nonce replay uses the prevHash walk (selectedChain, getBlockBySlot, immutableTip, API reads still trust the tail).
**High:** recoverTail can zero a whole chunk when the primary index is unreadable; no directory lock (two writers possible); torn immutable tip blocks promotion (errors swallowed, nothing halts/repairs); rollback candidate path lacks the >k guard.
**Medium:** non-atomic non-fsynced metadata rewrites; hash index not rewritten after truncate (maxSlot stale); pruneBefore unlink order; volatile put ignores short writes; Mithril-imported chunks re-opened by path without digest binding; SQLite->store commit hand-off best-effort.
**Low:** LMDB writeSync bypasses the async serialization.

### 7. Consensus (slice 7)
**Fixed:** default legacy chain selection on the live producer.
**High:** legacy chainSelection default (quorum votes; fixed on the mainnet unit, default in settings.ts still legacy); chainSelection.ts helper fabricated heights (unused by peerManager); opcert over-increment report-only on non-exact state; sigma leader threshold report-only on non-exact state; producer KES expiry checked only at startup (evolution 62 can sign an invalid block / throw); producer stateFile optional -> one-block-per-slot guard memory-only across restart.
**Medium:** nonce self-check ignores labHex/stored eta0; recordTickn prefers stored local eta0 over the evolver; clock raw wall clock with ±500 ms forge window; extraEntropy ignored by the evolver (mainnet NeutralNonce so currently moot).
**Low:** nonce window arithmetic floor vs ceil (exact on mainnet); KES over re-encoded body; tie-break edge cases; process-wide network geometry/genesis cache.

### 8. N2C LSQ + governance + Mithril/relay/perf (slice 8)
**High:** default ledgerStore=sqlite breaks almost all LSQ incl. every Conway governance query (connection closed on LsqUnanswerable) - mainnet runs lmdb; custom networks/devnets get preview genesis/geometry in LSQ.
**Medium:** no Mithril trust-boundary/retention check on acquired points; GovIndex answers tip facts for old points and never rolls back its base; LsqUnanswerable tears the connection; unbounded LSQ filter sets / whole-UTxO answer in memory; first governance query stalls on a full Conway->tip walk; dual-run verifier omits drepBoot/pulser/constitutionAnchors; Mithril unknown network maps to preprod aggregator; external mithril-client path skips in-process verification; no artifact pin; tar extraction has no size budget; N2N-WS handshake accepts only v14-15 vs docs saying 7-14.

## Priority order after this audit

Critical (before any Dijkstra claim or further mainnet exposure):
1. Dijkstra SUBLEDGER completeness and is_valid=false always-run rules (slice 2 critical a/b).
2. Storage read-path tail validation (parseIndex/readBlockBytes/tip) so torn tails cannot be served to API/chain-sync/promotion; directory lock.
3. Fail-closed mempool: no unvalidated admit/forge path when the validating mempool is unavailable.
4. Deploy b74329c to .180 and restart the producer (strictDatum fix + praos unit currently in the repo/unit; running pid 195350 predates the fix).
5. Era monotonicity at admission + consistent Dijkstra gating.

High: PPUP/MIR/BBODY/maxBlockHeaderSize (slice 3 high); Dijkstra governance sub-tx, margin floor, pledge leverage, collateral-return pointer, V3/V4 overlap (slice 2 high); N2N state timeouts/limits and tx-submission era/window (slice 4); opcert/KES per-slot checks and stateFile requirement (slice 7); slice 6 storage highs; slice 8 sqlite LSQ gap is deployment-default only.

Ponytail: this AUDIT.md is a condensed synthesis; the full per-slice JSON with every file:line is in the delegation transcripts named above, not copied in. Not re-verified line by line after the subagents. Risk: some "missing" rules may be delegated inside ledger-ts/gouroboros - the critical/high gaps called out are in Gerolamo's own validation/state paths.

## Re-audit 2026-12-18 (second pass, A8)

HEAD `0c72d90` (`night/26-past-horizon`). Read-only re-check of every critical/high finding above against the current code, one representative `file:line` + test per finding; no full re-audit of every low. Gates at this tree: `bun x tsc --noEmit -p tsconfig.json` exit 0; `bun test ./src --timeout 30000` 1720 pass / 30 skip / 0 fail (1750 tests, 272 files, 82.60s); `harbor gate gerolamo` PASS (typecheck + rules 318 pass / 0 fail).

**Verdict:** 3/3 criticals fixed; 18/27 highs fixed; 1 high partial and 8 high unfixed/conditional (A8's "0 open critical/high" is therefore not fully met). Residual highs are defaults/non-exact state/legacy-path issues; mainnet's unit (praos flag + LMDB snapshot-imported store) avoids most of them operationally.

### Criticals and highs — status

| Severity | Slice | Finding | Status | Evidence (file:line + test) |
|---|---|---|---|---|
| Critical | 2 | SUBLEDGER incomplete (child scripts/Plutus, required datums, metadata binding; phase-2 only top-level redeemers) | fixed | `src/consensus/rules/blockRulesPure.ts:600-638` child datum/metadata, `:728-736` sub-tx redeemers trigger phase 2; `src/consensus/rules/phase2.ts:192-215` sub-contexts + V1..V3 unsupported; tests `src/consensus/rules/dijkstraParity.test.ts:109`, `:165`, `src/consensus/plutus/phase2.test.ts:285`. Report text `dijkstraRules.ts:26,288` still says sub-tx script/Plutus rules "not enforced" (stale; test gap for direct sub-tx execution). |
| Critical | 2 | is_valid=false skips always-run phase-1 rules except collateral | fixed | `src/consensus/rules/blockRulesPure.ts:648-683` runs full `evaluateTxRules` with `isValid:false`; `src/consensus/rules/txRules.ts:159-163`; `src/consensus/rules/dijkstraParity.test.ts:58`. |
| Critical | 6 | parseIndex/readBlockBytes/tip accept torn-tail entries | fixed | `src/storage/chunkStore.ts:147-174` valid-prefix parse, `:184` readBlockBytes, `:276` tip; `src/storage/chunkStore.tornTail.test.ts:30-55`; `ee2a5df`. |
| High | 1 | no era-order enforcement at admission | fixed | `src/consensus/rules/txRules.ts:65` `txEraOrderError`; `src/mempool/ValidatingMempool.ts:240`; `src/mempool/conwayMempoolRules.ts:401`; `src/mempool/ValidatingMempool.test.ts:150`; `1abf0c1`. |
| High | 1 | Dijkstra gating inconsistent (rules, BlockFetch identity, bodyHash, BlockApplication, pparam merge) | partial | header decode gated at `src/consensus/blockHeaderParser.ts:390`, HFC triggers at `src/consensus/hfc/HardForkHistory.ts:49`; downstream still era-tag-only: `src/consensus/bodyHash.ts:265`, `src/consensus/BlockApplication.ts:59`, `src/consensus/pparams.ts:339`; `src/consensus/dijkstra/dijkstra.test.ts:35-53` covers the header gate only. |
| High | 2 | direct-deposit registration ordering across sub-tx levels | fixed | `src/consensus/rules/dijkstraRules.ts:219-269`; `src/consensus/rules/dijkstraAuditHigh.test.ts:130-154`; `0aca261`. |
| High | 2 | account-balance interval threading per level | fixed | `src/consensus/rules/dijkstraRules.ts:219-269`; `src/consensus/rules/dijkstraAuditHigh.test.ts:160-198`; `0aca261`. |
| High | 2 | governance validation for sub-txs uses top-level bodies only | fixed | `src/consensus/governance/govValidate.ts:65-71`; `src/consensus/governance/govSubTx.test.ts:73-102`; `0aca261`. |
| High | 2 | pool margin floor CIP-23 missing (report-only) | fixed/clarified | PV12 accepts registration below `minPoolMargin`, rewards clamp effective margin: `src/consensus/rules/dijkstraRules.ts:190-191`, `src/consensus/rewards.ts:192-195`; tests `dijkstraAuditHigh.test.ts:54,60`, `src/consensus/rewards.test.ts:75`; `126c8b8` (after `bc230bc`). |
| High | 2 | max pledge leverage encode-only, no enforcement/reward cap | fixed | `src/consensus/rewards.ts:138-146`; `src/consensus/rewards.test.ts:68`; `bc230bc`. |
| High | 2 | collateral-return pointer address not rejected | fixed | `src/consensus/rules/dijkstraRules.ts:186-189`; `src/consensus/rules/dijkstraAuditHigh.test.ts:87,91`; `bc230bc`. |
| High | 2 | spend/reference overlap rules for Plutus V3/V4 absent | fixed | `src/consensus/rules/dijkstraRules.ts:194-208`; `src/consensus/rules/dijkstraAuditHigh.test.ts:116,120,124`; `bc230bc`. |
| High | 3 | classic Shelley-Babbage PPUP update rules missing | fixed | `src/consensus/rules/ledgerChecks.ts:771` called at `src/consensus/rules/txRules.ts:458`; tests `src/consensus/rules/ledgerChecks.test.ts:312` (`:354,:373,:397,:416`); `d3df37a`. |
| High | 3 | BBODY block_body_size vs actual body unchecked (Shelley-Conway) | fixed | `src/consensus/rules/ledgerChecks.ts:671` (`:687`) called at `src/consensus/rules/blockRulesPure.ts:466`; tests `ledgerChecks.test.ts:269` (`:275,:293`); `d3df37a`. |
| High | 3 | maxBlockHeaderSize unenforced | fixed | `src/consensus/rules/ledgerChecks.ts:671` (`:682`); call `blockRulesPure.ts:466`; `ledgerChecks.test.ts:269,293`; `d3df37a`. |
| High | 3 | MIR certificate rules missing | fixed | `src/consensus/rules/ledgerChecks.ts:870` (`:922,:930`) called at `src/consensus/rules/txRules.ts:466`; tests `ledgerChecks.test.ts:436` (`:461,:467,:487,:493,:505`); `d3df37a`. |
| High | 5 | strictDatum container-accounting bypass | fixed | `src/mempool/strictDatum.ts:50-63`; `src/mempool/strictDatum.test.ts:37` (audit hex); `b74329c`. |
| High | 5 | fail-open path (mempool init failure or validate:false admits/forges unvalidated) | fixed | `src/network/index.ts:352-354`; `src/network/n2c/LocalTxSubmitHost.ts:99`; `src/network/n2n/N2NTxSubmissionHost.ts:157-161`; `src/network/peerManager.ts:1271-1275`; `src/pool/BlockProducer.ts:647-655`; `src/pool/BlockProducer.test.ts:268`; `6657a8f`/`a4de47e`. Test gap: no direct unit for the unavailable-mempool reply (N2N/N2C/HTTP source guards only). |
| High | 6 | recoverTail can zero whole chunk when primary index unreadable | fixed | `src/storage/chunkStore.ts:348-353`; `src/storage/chunkStore.recover.test.ts:9-20`; `4d6a8e8`. |
| High | 6 | no directory lock (two writers possible) | fixed | `src/storage/chunkStore.ts:106` `acquireWriterLock`, `src/storage/dirLock.ts`; `src/storage/dirLock.test.ts:11,40`; `0dc52f6`. |
| High | 6 | torn immutable-tip blocks promotion (errors swallowed, nothing halts/repairs) | unfixed | `src/consensus/ConsensusOrchestratooor.ts:3544-3566` catches write/promote errors into `noteBlockStoreMirrorFailure` (metric/log only); `src/storage/nodeBlockStore.ts:138-143` logs promote error only; `src/storage/nodeBlockStore.counter.test.ts:4` covers the counter only. |
| High | 6 | rollback candidate path lacks >k guard | unfixed | candidate branch `src/consensus/ConsensusOrchestratooor.ts:3619-3635` calls `rollbackChainTo` without depth check; guard exists only in non-candidate branch `:3662-3664` and `rollbackOurChainTo` `:3093-3099`; no test for the candidate branch. |
| High | 7 | legacy chainSelection default in settings.ts still legacy | unfixed (operational flag) | `src/config/settings.ts:85` default `"legacy"`; `src/consensus/chainsel/ChainSelDriver.ts:69` fallback legacy; `ChainSelDriver.test.ts:37` asserts legacy default. Mainnet unit passes `--chain-selection praos` (not a code-default fix). |
| High | 7 | chainSelection.ts helper fabricated heights (unused by peerManager) | unfixed | `src/consensus/chainSelection.ts:45-51` stand-in array; legacy caller `src/consensus/ConsensusOrchestratooor.ts:3620`; no new test. |
| High | 7 | opcert over-increment report-only on non-exact state | residual conditional | `src/consensus/rules/leaderCheck.ts:78` flag false, `:301` strict only when `stateExact` (exact LMDB snapshot); tests `leaderCheck.test.ts:77,93,117` show report on non-exact. |
| High | 7 | sigma leader threshold report-only on non-exact state | residual conditional | `src/consensus/rules/leaderCheck.ts:61` flag false, `:277` strict only when exact; `leaderCheck.test.ts:82`; strict on exact LMDB snapshot. |
| High | 7 | producer KES expiry checked only at startup | fixed (source; test gap) | `src/pool/BlockProducer.ts:618-628` per-slot evolution guard; existing window test `src/pool/BlockProducer.test.ts:159`; `b8fcaed` (no dedicated per-slot test added). |
| High | 7 | producer stateFile optional (one-block-per-slot guard memory-only) | fixed (source; test gap) | `src/pool/BlockProducer.ts:259-261` throws when `!dryRun && !stateFile`; `src/pool/BlockProducer.safety.test.ts:86` write-failure case; `b8fcaed` (no direct missing-stateFile test). |
| High | 8 | default ledgerStore=sqlite breaks almost all LSQ / Conway governance queries | unfixed (deployment default) | `src/config/settings.ts:68` default `"sqlite"`; `src/network/n2c/LocalStateQueryHost.ts:296` throws `LsqUnanswerable`, abort `:171`; mainnet runs lmdb (no code default change, no new test). |
| High | 8 | custom networks/devnets get preview genesis/geometry in LSQ | unfixed | `src/network/n2c/LocalStateQueryHost.ts:66` `networkFromMagic` knows only preview/preprod/mainnet; `src/network/n2c/eraHistory.ts:38-40` returns null for custom; `src/network/n2c/lsq/queries.ts:84-99` null falls back to preview genesis/geometry; no new test. |

### Remaining medium/low (post-fix delta; not re-audited line by line)

- Slice 1: no per-era `TranslateEra` ledger-state translation; era-boundary resolution assumptions; static `LAST_REACHABLE_ERA=6` coexists with runtime `lastReachableEra()`. Dijkstra gating partial as above.
- Slice 2: stale SUBLEDGER report text (`dijkstraRules.ts:26,288`); legacy Musashi Dijkstra block decode missing; bootstrap chain-code length era gate; batch explorer index offsets; no cross-path parity tests (mempool/live/replay/rollback). Child-datum/metadata/validity parity tests exist (`dijkstraParity.test.ts:58-202`, `govSubTx.test.ts:73-102`).
- Slice 3: allowedLanguages; script_data_hash integrity incomplete; `TREASURY_VALUE_STRICT=false` (`txRules.ts:59`) though withdrawals account strict is true (`txRules.ts:52`); governance verdict skip on decode errors/non-strict tip; malformed proposal checks incomplete; bootstrap collateral; leader sigma/opcert on non-exact; low V1/V2 result and aux metadata.
- Slice 4: fixed mediums `1abf0c1`/`ff5fe1e`: handshake role flags (`N2NHandshakeResponder.ts:25-27,58-59,141-142`, test `N2NHandshakeResponder.test.ts:63`), ChainSync/TxSubmission/KeepAlive/BlockFetch per-state limits (`n2nStateGuard.ts`), tx-submission era/unacked cap (tests `N2NTxSubmissionHost.test.ts:90,98,126`), keep-alive gating (`N2NKeepAliveHost.test.ts:21`), ChainSync timeouts (`N2NChainSyncHost.test.ts:117`). Remaining: query mode unsupported; BlockFetch range cap 256 -> MsgNoBlocks; lows (refusal reasons, outbound version table 7..14, simultaneous-open, client timeout, FindIntersect unbounded, serial BlockFetch, no TxSubmission state machine).
- Slice 5: fixed mediums `a4de47e`: DRep withdrawal rule (`conwayMempoolRules.ts:434-438`, test `mempoolWithdrawals.test.ts:76`), sub-tx ExUnits (`conwayMempoolRules.ts:238`, test `dijkstraMempool.test.ts:66`), phase-2 re-eval (`ValidatingMempool.ts:508-520`, test `ndcLedgerRules.test.ts:169`). Remaining: treasury value report-only at admission; `snapshotForBlock` dependency skip ignores sub-tx inputs (`ValidatingMempool.ts:551`); GOV admission-only not re-run on revalidation (`ValidatingMempool.ts:260-271`); lows (no dedupe, over-strict body checks, stopgap scan, no TTL/eviction).
- Slice 6: fixed mediums `ff5fe1e`/`481ef43`/`4d6a8e8`: durable metadata fsync (`durableFs.test.ts:27,38,56`), hash index rebuilt after truncate/prune (`chunkStore.truncateIndex.test.ts:11`, `durableFs.test.ts:71`), Mithril seed digest binding (`durableFs.test.ts:99-118`). Remaining: SQLite->store commit handoff best-effort; LMDB `writeSync` bypasses async serialization (low); promotion/rollback high residuals above.
- Slice 7: fixed medium `1abf0c1`: nonce self-check labHex/eta0 (`nonceStartCheck.test.ts`). Remaining: `recordTickn` local eta0 preference; raw wall-clock ±500 ms forge window; extraEntropy ignored; lows (KES window floor/ceil, tie-break edges, process-wide geometry cache).
- Slice 8: fixed medium `ff5fe1e`: Mithril digest binding (R11; `durableFs.test.ts:99-118`). Remaining: Mithril trust-boundary/retention checks; GovIndex old-point facts/rollback; unbounded LSQ filter sets/whole-UTxO answer; first governance query full walk; dual-run omissions; unknown network -> preprod aggregator; external `mithril-client` path skips in-process verify; no artifact pin; tar extraction size budget; N2N-WS version mismatch. Default SQLite/custom LSQ high residuals above.

Post-audit Musashi-driven fixes also present (not in the original high list, noted for completeness): `bf29d60` Dijkstra header hash covers header_body + raw KES signature (protocol 12+); `835003e` uncompressed 192/96 BLS key in pool registration; `75a02f3` pool certificates do not require owner vkey witnesses; `032fa6b` same-slot fork whose parent is not adoptable is not malice.

Test counts for this re-audit are in `docs/AUDIT_CLOSURE.md`.
