# 08-medium — Medium profile: dapp-grade history and a measured footprint

**Status:** done
**Size:** S
**Depends on:** `After #05`

## Task

Confirm medium is the shipped default and record its footprint: full tx/block history, reward
history on, explorer on, ledger retention at the 30-epoch default. No new storage code expected.

## Acceptance

1. `indexProfileDefaults("medium")` is `{}` (operator flags untouched); profile features all true.
2. `docs/PLAN_BLOCKFROST_PROFILES.md` carries the measured preprod number.
3. `harbor gate gerolamo` passes after the doc change.

## Files

- **May create/modify:** `docs/PLAN_BLOCKFROST_PROFILES.md`, `tasks/**`
- **Must not touch:** storage writers, bundled genesis dirs

## Gate

- `types: bun x tsc --noEmit -p tsconfig.json`
- `unit: bun test src/config/indexProfileDefaults.test.ts --timeout 30000`

## Decisions for the human

Measured preprod medium = 101 GB (20 GB chunks + 6.9 GB LMDB + 74 GB explorer); default profile, no code change needed.

Measured preprod medium = **101 GB** (20 GB chunks + 6.9 GB LMDB + 74 GB explorer) from the live
relay store; confirm that counts as the medium measurement.
