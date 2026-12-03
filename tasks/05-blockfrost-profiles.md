# 05-blockfrost-profiles — One Blockfrost API with tiny (Kupo mode) / light / medium / archive index profiles

> Phase 1 of `docs/PLAN_BLOCKFROST_PROFILES.md`: settings + capability surface. The index-depth
> work is slices 06/07/08, one per profile.

**Status:** done
**Size:** M
**Depends on:** none

## Task

Introduce `indexProfile: "tiny" | "light" | "medium" | "archive"` (default `medium`) as a config/flag
setting, and make the Blockfrost root answer a **capability document** for the selected profile.
A path the profile does not serve returns a Blockfrost-shaped `400/501` (`status_code`, `error`,
`message`) instead of a bare 404. No storage behaviour changes in this slice — the profiles are
declared, exposed and testable first.

## Asked vs inferred

- **Asked explicitly:** four Blockfrost options (tiny/Kupo mode, light, medium, archive) inside Gerolamo.
- **Inferred:** profiles are an index-depth setting on one API, not three APIs or a db-sync dependency.
- **Out of scope:** retention/backfill workers, reward-history gating, archive backfill, `/ipfs`, `/nutlink`, `/metrics`, PostgreSQL.

## Acceptance

1. `bun test src/api/blockfrost --timeout 30000` exits 0 and includes tests for: default profile `medium`; root capability document lists the selected profile's paths; a masked path returns `400/501` with `status_code/error/message`.
2. `bun x tsc --noEmit -p tsconfig.json` exits 0.
3. `docs/CONFIG.md` documents `--index-profile` / `indexProfile` with its default and the three values.

## Files

- **May create/modify:** `src/config/settings.ts`, `src/api/blockfrost/**`, `src/api/miniBlockfrost.ts`, `docs/CONFIG.md`, tests beside them
- **Must not touch:** `src/config/*/genesis*`, `docs/parity/`, consensus rules, SQLite/LMDB schemas

## Gate

- `types: bun x tsc --noEmit -p tsconfig.json`
- `unit: bun test src/api/blockfrost --timeout 30000`

## Loaded skills

- `gerolamo-node-orientation`: settings-are-flags rule and repo gates
- Not loading `bun-aot-compilation`: no build change in this slice

## Decisions for the human

PR #11 merged (`8d5d968`). Phase 1 shipped.

PR #11 merged (`8d5d968`). Phase 1 shipped: profile settings, capability root, masked-path 400s.

PR #11 open (gate digest `228b57a04b4409b7`); operator merges. Phase 1 only: no storage gating yet.

Profile semantics are fixed in `docs/PLAN_BLOCKFROST_PROFILES.md`: **tiny** is Kupo mode (pruned chain, no history), **light** keeps the full chain, **medium** keeps reward history, **archive** is db-sync depth. Retention choices are flags defaulting on. Default profile is **medium**; say so if light should be the shipped default.

---

## Output contract (what the agent must produce)

- Branch `night/NN-slug`, commits as it goes (never one giant commit at the end).
- A PR body containing: the verified gate verdict, the diff size, tokens spent, and any rejected approaches.
- **No merge.** No push to main. No deploy.
- If blocked: push the branch, comment with one question and a recommended answer, label `needs-decision`, stop.
