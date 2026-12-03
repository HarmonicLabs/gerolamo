# Blockfrost in Gerolamo — one API, three index profiles

Status: proposed 2026-12-03 (decisions from Mike: light keeps the full chain blockstore;
medium keeps reward history; both are optional flags, on by default).

## Why

Blockfrost is retiring its public hosted API. The run-your-own stack is cardano-db-sync +
blockfrost-backend-ryo: PostgreSQL, ~438 GB mainnet database, 64 GB RAM, 700 GB SSD, 1–3 days
sync. Gerolamo already serves **117/129 Blockfrost paths** (115 schema-validated) from its own
LMDB ledger + explorer SQLite, with no PostgreSQL and no db-sync. This plan turns that into a
first-class, profile-selected offering: one API surface, three storage/index depths.

Not in scope: Blockfrost platform features (`/ipfs/*`, `/nutlink/*`, `/metrics*`) — 12 paths that
are not chain data.

## Profiles

| | light | medium | archive |
|---|---|---|---|
| chain block store | **full** (decision) | full | full |
| UTxO + address index | yes | yes | yes |
| block/tx history | recent window | full | full |
| asset / pool / epoch endpoints | latest + current | full current-state | full historical |
| reward history | no | **yes** (decision) | yes |
| per-epoch stake snapshots | current only | recent + current | all |
| governance history | current | current | full |
| API paths served | subset + capabilities doc | ~all chain-data paths | ~all chain-data paths |
| Extra flags | `index.keepFullChain` (default true) | `index.rewardHistory` (default true) | all forced on |

Both "light keeps full chain" and "medium keeps rewards" are **defaults, not laws**: each becomes
an explicit config flag so operators can trade disk for history later.

## Resource estimates (revised for the decisions)

| Profile | Mainnet disk | Mainnet RAM | CPU | Preprod disk | Preprod RAM | Sync |
|---|---|---|---|---|---|---|
| light | 270–330 GB (chain ~240 GB + UTxO/address index) | 6–8 GB | 2–4 | 25–40 GB | 4 GB | minutes (Mithril) + index |
| medium | 450–600 GB (chain + tx/block + reward history) | 16 GB | 4–8 | 100–130 GB | 8–12 GB | hours (Mithril + backfill) |
| archive | 700 GB–1 TB (db-sync-class depth) | 32–64 GB | 8+ | 130–170 GB | 12–16 GB | 1–3 days or snapshot + backfill |

Basis: Kupo README (220 GB unpruned / 12 GB pruned), db-sync README (mainnet Postgres 438 GB,
node 203 GB, ledger 10 GB, 64 GB RAM, 700 GB SSD), Mithril snapshot sizes (mainnet ~237 GB,
preprod ~20 GB), measured preprod `explorer.db` 74 GB. Mainnet Gerolamo numbers are extrapolated,
not yet measured — the plan's first archive measurement must replace them.

## Architecture

- One binary, one `/api/v0/*` router. `indexProfile: "light" | "medium" | "archive"` in
  `config.json` (flag `--index-profile`).
- Capability mask: root `GET /` returns the profile's served paths in Blockfrost's root shape;
  a path outside the mask answers Blockfrost-shaped `400/501` (`status_code`, `error`,
  `message`), never a bare 404.
- Writers are profile-gated: explorer worker tables (blocks/txs), reward/delegation history,
  governance history, epoch stake snapshots. Retention runs per profile (light: window;
  medium: full tx history, rewards full by default; archive: no pruning).
- Block store is untouched by profile choice (light keeps full chain, per decision); only the
  optional `index.keepFullChain=false` enables chunk pruning later.
- Mithril bootstrap stays the fast path for every profile; archive additionally needs the
  historical index backfill from the chunk store (existing `extract` / `read-raw-chunks`).

## Delivery phases

1. **Settings + capability doc**: `indexProfile` setting, config docs, capability root,
   Blockfrost-shaped unsupported-path errors. Gate: route tests + settings docs.
2. **light**: explorer worker off/windowed, UTxO/address-only index, endpoints masked,
   measured disk on preprod vs the full explorer DB.
3. **medium**: full tx/block history + reward history on by default; measure preprod disk and
   `bun test` route conformance.
4. **archive**: backfill all history from chunks, no pruning, replace the estimate table with a
   measured run (preprod first).

Each phase is a harbor slice; acceptance must include a measured disk/RAM number, not an estimate.
