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
