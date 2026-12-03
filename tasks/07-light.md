# 07-light — Light profile: full chain, tx-by-hash, no indexed history

**Status:** done
**Size:** M
**Depends on:** `After #05`

## Task

Ship light as full-chain Kupo-plus: tx-by-hash on demand from the block store, no indexed
address/asset history, no reward history, explorer off and a four-epoch report window, while the
capability document masks the indexed endpoints.

## Acceptance

1. `bun test src/api/blockfrost src/config/indexProfileDefaults.test.ts` exits 0 with the txByHash/indexedHistory split.
2. `bun x tsc --noEmit -p tsconfig.json` exits 0.
3. `docs/PLAN_BLOCKFROST_PROFILES.md` records the light decision and the ~27 GB preprod estimate.

## Files

- **May create/modify:** `src/api/blockfrost/**`, `src/config/settings.ts`, `docs/CONFIG.md`, docs/plan
- **Must not touch:** bundled genesis dirs, `docs/parity/`

## Gate

- `types: bun x tsc --noEmit -p tsconfig.json`
- `unit: bun test src/api/blockfrost src/config/indexProfileDefaults.test.ts --timeout 30000`

## Decisions for the human

PR #14 merged (`80500cb`).

PR #14 open. No measured light store yet; ~27 GB is extrapolated from the measured tiny/medium runs.
