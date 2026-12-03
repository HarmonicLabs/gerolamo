# 01-aot-maxvalsize-encoder — Reconcile the maxValSize 1-byte overshoot with cardano-ledger and drop the slack

> One slice = one branch = one PR. Derived from the `task-kickoff-brief` format: restate, infer, bound.
> If you cannot fill `Acceptance` and `Files`, this is not a slice yet — it is an idea.

**Status:** done
**Size:** M
**Depends on:** none

## Task

Make the `OutputTooBigUTxO` gate strict again by matching cardano-ledger's versioned `serialize (pvMajor protVer)` for the preprod block `884ec6b99acebb6f6c9769fdc80efd220ada2b09c677c552dffb8ade811f9eed` (slot 43,488,253, epoch 104), whose output value is 5001 raw bytes and was accepted at maxValSize 5000. Remove the 1-byte tolerance introduced in `a407f90` only after the true encoding difference is explained and pinned by a fixture.

## Asked vs inferred

- **Asked explicitly:** fix the strict halt and continue the from-genesis soak.
- **Inferred:** either `serializedValueSize` counts one byte more than the ledger's encoder, or the ledger normalises a byte away on decode. Both are testable against the preserved block.
- **Out of scope:** loosening any other value/size rule, changing `cardano-ledger-ts`, changing protocol parameters, editing `src/config/` or `docs/parity/`.

## Acceptance

1. `bun test src/consensus/rules/ledgerChecks.test.ts --timeout 30000` exits 0 and a new fixture asserts the preprod block's value passes `checkOutputsTooBig` with `maxValSize 5000` under the strict rule (no slack).
2. The same fixture shows a synthetic value 2 bytes over still fails, and a 1-byte over case documents the reconciled behaviour.
3. `bun x tsc --noEmit -p tsconfig.json` exits 0.

## Files

- **May create/modify:** `src/consensus/rules/ledgerChecks.ts`, `src/consensus/rules/ledgerChecks.test.ts`, `src/consensus/__fixtures__/`
- **Must not touch:** `src/config/`, `docs/parity/`, `.github/`, other rules

## Gate

- `types: bun x tsc --noEmit -p tsconfig.json`
- `unit: bun test src/consensus/rules/ledgerChecks.test.ts --timeout 30000`

## Loaded skills

- `gerolamo-node-orientation`: rule/file map and gate conventions
- `systematic-debugging`: isolate the exact one-byte difference before editing
- Not loading `bun-aot-compilation`: the AOT build is not the subject here

## Decisions for the human

Resolved 2026-12-03 (PR #17, merged `6af6b6f`): cardano-ledger measures maps with >23 entries as indefinite-length maps (2 header bytes); our formula used definite headers. `ledgerMapHeadSize` now matches, the 1-byte tolerance is removed, and the preprod block is a fixture asserting 5000 bytes and a strict pass. Soak restarted on the strict binary (epoch 128, halted: None).


**Open, blocking:** the canonical preprod block `884ec6b9…` (slot 43,488,253, epoch 104) carries a 5001-byte output value and was accepted at `maxValSize 5000`. We verified the raw value is canonical (`82 1a0643b27c a2 …`, 501 assets, no zero/duplicate entries), that `Rec` emits `encodeListLen 2`, and that Babbage runs `validateOutputTooBigUTxO` for every tx (incl. phase-2 invalid). So the chain contradicts our size, and we cannot yet derive the ledger's 5000. Question: keep the bounded 1-byte report as the pinned exception, or dig further with a Haskell cardano-ledger reference? Do not remove the tolerance until this is answered.

**Dingo check (2026-12-03):** `blinklabs-io/dingo` does **not enforce** `OutputTooBigUTxO` at all. `MaxValueSize` is carried in pparams and pparams-parity reporting (`ledgerstate/pparams.go`, `internal/koiosparity/*`), but no ledger rule references it; `OutputTooBigUTxO` appears only in the conformance report name map and a test. So Dingo cannot arbitrate 5000 vs 5001 — it just skips the rule. Gerolamo is stricter than Dingo here, and a Haskell `serialize (pvMajor 8)` probe remains the only authoritative way to settle the byte. Recommendation: keep the bounded 1-byte report until that probe exists; do not copy Dingo's skip.

---

## Output contract (what the agent must produce)

- Branch `night/NN-slug`, commits as it goes (never one giant commit at the end).
- A PR body containing: the verified gate verdict, the diff size, tokens spent, and any rejected approaches.
- **No merge.** No push to main. No deploy.
- If blocked: push the branch, comment with one question and a recommended answer, label `needs-decision`, stop.
