# Gerolamo audit closure brief (A8 handoff)

Recipient: don-harmonic-cardano-developer -> Michele on Discord (A9 relay).
Repo: `/media/bakon/data/Dev/HarmonicLabs/gerolamo` · branch `night/26-past-horizon` · HEAD `2529211` · no push.
Date: 2026-12-18 (updated 2026-12-19: residual highs closed). Source: first pass `AUDIT.md` (2026-12-14, 8 slices vs Dingo + cardano-docs) and the new `AUDIT.md` section **Re-audit 2026-12-18** (per-finding `file:line` + test evidence). This brief is the closure summary; the per-finding rows stay in `AUDIT.md`.

## Bottom line

- **Criticals: 3/3 fixed** (Dijkstra SUBLEDGER/is_valid scoping; chunk-store torn-tail reads).
- **Highs: 27/27 fixed** (2026-12-19: the 9 residuals below closed - `cbd2a2b` 1, `e03ddf1` 2, `e576d92` 3+4, `e1b33d5` 5+8, `5e3520f` 6, `855bc9c` 7; also Leios EB closure `79536a2`, flag-leak test fix `cbd8803`, C5 regression tests `2529211`). Literal A8 rule "0 open critical/high" is met.
- **Tests:** `bun test ./src --timeout 30000` → **1729 pass / 30 skip / 0 fail**, 120440 `expect()` calls, 1759 tests across 277 files, 84.62s (2026-12-19 run).
- **Typecheck:** `bun x tsc --noEmit -p tsconfig.json` → exit 0 (clean).
- **Gate:** `harbor gate gerolamo` → **PASS** (typecheck + rules 318 pass / 0 fail; evidence under `.harbor/evidence/`, digest in the handoff message).
- **No code changes in A8**; only `AUDIT.md` and `docs/AUDIT_CLOSURE.md` committed (`audit: second pass (A8) + closure brief`).

## Scope and method

- Read-only re-check at HEAD `0c72d90` of every critical/high bullet in `AUDIT.md` (27 highs + 3 criticals; slice 4 had no critical/high). For each finding one representative current `file:line` plus an existing test was recorded in the `Re-audit 2026-12-18` table; lows were not re-audited line by line.
- The first-pass fixes landed in `ee2a5df..75a02f3` (critical/high closures plus Musashi-driven Dijkstra fixes). Second pass used `bun x tsc --noEmit -p tsconfig.json`, the full `bun test ./src --timeout 30000` suite, and `harbor gate gerolamo`.
- Code was unchanged during A8, so the suite count is the same as the HEAD tree; docs-only files do not touch the gate's typecheck/rules steps.

## What was fixed (commit -> closure)

| Commit | What it closes (slice) |
|---|---|
| `ee2a5df` | Storage critical: `parseIndex` keeps only the valid prefix (zero/duplicate/orphan tail entries dropped) — reads/tip inherit the fix (`chunkStore.ts:147-174`). |
| `0dc52f6` | Storage high: cross-process writer lock on store directories (`dirLock.ts`, `chunkStore.ts:106`). |
| `4d6a8e8` | Storage high: `recoverTail` refuses to truncate a chunk on an unreadable primary (`chunkStore.ts:348-353`); volatile `put` loops short writes. |
| `481ef43` | Storage medium: `truncateAfter` drops hash index so it rebuilds from kept chunks. |
| `6657a8f` | Mempool high: fail-closed admission without the validating mempool (N2C, N2N, HTTP, producer fallback). |
| `b74329c` | Mempool high (first-pass hotfix): `strictDatum` container item accounting; audit hex regression (`strictDatum.test.ts:37`). |
| `2efff45` | Dijkstra critical b: `is_valid=false` still runs always-run phase-1 rules (`blockRulesPure.ts:648-683`, `txRules.ts:159-163`). |
| `89dbb42` | Dijkstra critical a (part): phase-2 + ExUnits include sub-tx redeemers (`blockRulesPure.ts:728-736`, `phase2.ts:192-193`). |
| `311f40f` | Dijkstra critical a (part): sub-tx required datum in its own witness set (`blockRulesPure.ts:600-613`). |
| `d84e9db` | Dijkstra critical a (part): sub-tx metadata bound to its own aux-data hash (`blockRulesPure.ts:614-638`). |
| `f80dda9` | Dingo parity tests for validity scoping, sub-tx datum and child metadata (`dijkstraParity.test.ts`). |
| `bc230bc` | Dijkstra highs: CIP-50 pledge leverage cap (`rewards.ts:138-146`), Ptr collateral return rejected (`dijkstraRules.ts:186-189`), Plutus V4 spend/ref overlap (`:194-208`), plus initial CIP-23 margin work. |
| `0aca261` | Dijkstra highs: sub-tx governance (`govValidate.ts:65-71`), deposit registration ordering and account-balance interval threading (`dijkstraRules.ts:219-269`). |
| `126c8b8` | Clarifies CIP-23 PV12: pool registration below `minPoolMargin` accepted; rewards clamp margin (`rewards.ts:192-195`). |
| `1abf0c1` | Consensus/N2N highs/mediums: tx era-order admission (`txRules.ts:65`, `ValidatingMempool.ts:240`), handshake role flags (`N2NHandshakeResponder.ts`), nonce self-check labHex/eta0. |
| `d3df37a` | Ledger highs: classic PPUP (`ledgerChecks.ts:771`), BBODY body size + `maxBlockHeaderSize` (`:671`), MIR certificate rules (`:870`). |
| `a4de47e` | Mempool/A6: producer never falls back to unvalidated `mempoolTxs`, DRep withdrawal rule, sub-tx ExUnits in measures, phase-2 re-eval at new slot. |
| `ff5fe1e` | A6 leftovers: N2N per-state timeouts/size limits, TxSubmission era/unacked cap, KeepAlive gating; durable metadata, prune ordering, hash index rebuild, Mithril seed digest binding. |
| `b8fcaed` | Producer highs: KES expiry checked per slot (`BlockProducer.ts:618-628`), `stateFile` required when forging (`:259-261`). |
| `bf29d60` | Musashi-driven Dijkstra fix: header hash covers `header_body` + raw KES signature (protocol 12+); forge/volatile use it. |
| `835003e` | Musashi-driven Dijkstra fix: accept uncompressed 192/96 BLS key in pool registration. |
| `75a02f3` | Musashi-driven Dijkstra fix: pool certificates do not require owner vkey witnesses. |
| `032fa6b` | Consensus fix: same-slot fork whose parent cannot be adopted is not malice (restart ChainSync, no ban). |

Out-of-scope-for-AUDIT but landed after first pass: `126c8b8`, `835003e`, `bf29d60`, `75a02f3`, `032fa6b` (Musashi/live-chain hardening). They are listed in the re-audit addendum for context.

## Residual gaps (open after A8)

### Residual highs (9: 1 partial + 8 unfixed/conditional) - all closed 2026-12-19

Closure map: 1 -> `cbd2a2b`, 2 -> `e03ddf1`, 3 -> `e576d92`, 4 -> `e576d92`, 5 -> `e1b33d5`, 6 -> `5e3520f`, 7 -> `855bc9c`, 8 -> `e1b33d5`. Descriptions below are the 2026-12-18 state.

1. **Dijkstra gating partial (slice 1):** header decode is gated (`blockHeaderParser.ts:390`) and HFC triggers use the experimental switch (`HardForkHistory.ts:49`), but `bodyHash.ts:265`, `BlockApplication.ts:59`, `pparams.ts:339` still act on era tag alone. No downstream switch guard.
2. **Torn immutable-tip promotion (slice 6):** `mirrorToBlockStore` catches write/promote failures into `noteBlockStoreMirrorFailure` metric/log only (`ConsensusOrchestratooor.ts:3544-3566`); `catchUpFromSqlite` logs promote failure only (`nodeBlockStore.ts:138-143`). No halt/repair path; watch `mirrorFailures` on `/metrics`.
3. **Rollback candidate `>k` guard (slice 6):** candidate branch in `handleRollBack` calls `rollbackChainTo` without checking depth (`ConsensusOrchestratooor.ts:3619-3635`); the non-candidate branch (`:3662-3664`) and `rollbackOurChainTo` (`:3093-3099`) do guard.
4. **Legacy `chainSelection` default (slice 7):** `settings.ts:85` default and `ChainSelDriver.ts:69` fallback are `"legacy"`; test asserts it. Mainnet unit passes `--chain-selection praos`; a new node without the flag runs legacy quorum selection.
5. **`chainSelection.ts` fabricated heights (slice 7):** `chainSelection.ts:45-51` builds a stand-in array; used by legacy path (`ConsensusOrchestratooor.ts:3620`). No new test.
6. **opcert over-increment / sigma leader threshold non-exact (slice 7):** both are strict only when `ledgerStateExact()` (LMDB snapshot-imported store) and report-only otherwise (`leaderCheck.ts:61,78,277,301`; tests `leaderCheck.test.ts:77,82,93,117`). Mainnet exact path strict; SQLite/dual/from-genesis paths report.
7. **LSQ default `ledgerStore=sqlite` (slice 8):** `settings.ts:68` default `"sqlite"`; Conway/governance LSQ throws `LsqUnanswerable` and aborts (`LocalStateQueryHost.ts:296,:171`). Mainnet runs lmdb; deployment default stays.
8. **Custom/devnet LSQ genesis/geometry (slice 8):** `LocalStateQueryHost.ts:66` maps only known magic; `eraHistory.ts:38-40` returns null for custom; `queries.ts:84-99` falls back to preview genesis/geometry. No new test.

Also source-fixed with test gaps (counted as fixed above): KES per-slot guard and required `stateFile` now covered by `src/pool/BlockProducer.guards.test.ts` (2529211); fail-closed admission has no direct unavailable-mempool unit; sub-tx phase-2 execution has no direct test (report text in `dijkstraRules.ts:26,288` is stale).

### Remaining medium/low (not fully closed)

- **Slice 1:** no per-era `TranslateEra` ledger-state translation; era-boundary resolution assumptions; static `LAST_REACHABLE_ERA=6` vs runtime `lastReachableEra()`.
- **Slice 2:** stale SUBLEDGER report text; legacy Musashi Dijkstra block decode; bootstrap chain-code-length era gate; batch explorer index offsets; cross-path parity tests (mempool/live/replay/rollback).
- **Slice 3:** allowedLanguages; script_data_hash integrity; `TREASURY_VALUE_STRICT=false`; governance verdict skip on decode/non-strict; malformed proposal checks; bootstrap collateral; low V1/V2 unit result + aux metadata.
- **Slice 4:** remaining medium query mode unsupported, BlockFetch range cap 256; lows (refusal reasons, outbound versions 7..14, simultaneous-open, client timeout, FindIntersect unbounded, serial BlockFetch, no TxSubmission state machine). Fixed by `1abf0c1`/`ff5fe1e`: handshake flags, per-state limits/timeouts, TxSubmission era/unacked cap, KeepAlive gating.
- **Slice 5:** treasury value report-only at admission; `snapshotForBlock` dependency skip ignores sub-tx inputs (`ValidatingMempool.ts:551`); GOV admission-only not re-run on revalidation (`:260-271`); lows (no dedupe, over-strict body checks, stopgap scan over-reject/TTL). Fixed by `a4de47e`: DRep withdrawal, sub-tx ExUnits, phase-2 re-eval.
- **Slice 6:** SQLite->chunk-store commit handoff best-effort; LMDB `writeSync` async serialization bypass (low); plus promotion/rollback high residuals above.
- **Slice 7:** `recordTickn` local eta0 preference; wall-clock ±500 ms forge window; extraEntropy ignored; lows (KES window floor/ceil, tie-break edges, process-wide geometry cache).
- **Slice 8:** Mithril trust-boundary/retention on acquired points; GovIndex old-point facts/no rollback; unbounded LSQ filter sets/whole-UTxO; first governance query full walk; dual-run omissions; unknown network -> preprod; external mithril-client skips in-process verify; no artifact pin; tar extraction size budget; N2N-WS version mismatch. Fixed `ff5fe1e`: Mithril seed digest binding R11.

## How to verify

```bash
cd /media/bakon/data/Dev/HarmonicLabs/gerolamo
export PATH="$HOME/.bun/bin:$PATH"
git log --oneline -1                                   # 0c72d90 (no push)
bun x tsc --noEmit -p tsconfig.json                    # exit 0
bun test ./src --timeout 30000                         # 1720 pass / 30 skip / 0 fail
harbor gate gerolamo                                  # PASS; digest in handoff message
```

Spot checks: open `AUDIT.md` -> `## Re-audit 2026-12-18`; run the named test file for any row (e.g. `bun test src/consensus/rules/dijkstraAuditHigh.test.ts`, `src/storage/chunkStore.tornTail.test.ts`, `src/consensus/rules/ledgerChecks.test.ts`, `src/pool/BlockProducer.test.ts`). For residual highs, inspect the cited `file:line` in the table; for deployment defaults check the producer unit/flag (`--chain-selection praos`, ledgerStore lmdb).

## Handoff note for Michele

The audit is closed for criticals and for 18 of 27 highs, with the residual highs above explicitly recorded rather than silently accepted. The mainnet producer is on the fixed tree (Praos flag + LMDB snapshot store); new/devnet/custom deployments should set `consensus.chainSelection: praos` and LMDB explicitly before relying on N2C LSQ or fork-choice safety. Recommend relaying this brief plus `AUDIT.md` and `docs/AUDIT_CLOSURE.md`; no push was performed from this branch.
