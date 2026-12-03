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

| | **tiny (Kupo mode)** | light | medium | archive |
|---|---|---|---|---|
| chain block store | **pruned window** (Kupo-class) | **full** (decision) | full | full |
| UTxO + address index | yes | yes | yes | yes |
| block/tx history | recent only | **tx-by-hash on demand**, no indexed history | full | full |
| asset / pool / epoch endpoints | current only | latest + current | full current-state | full historical |
| reward history | no | no | **yes** (decision) | yes |
| per-epoch stake snapshots | no | current only | recent + current | all |
| governance history | no | current | current | full |
| API paths served | UTxO/address/submit subset | subset + capabilities doc | ~all chain-data paths | ~all chain-data paths |
| Extra flags | `index.keepFullChain=false` (default), `index.pruneAfterEpochs` | `index.keepFullChain=true` | `index.rewardHistory=true` | forced: explorer on, `ledgerKeepEpochs=10000` (no prune) |

Naming: config value is `tiny`; the docs and UI label it **"tiny (Kupo mode)"** so operators
recognise the trade-off immediately. Tiny is the only profile that prunes the chunk store, and
it is the closest analogue to a pruned Kupo index (~12 GB pruned vs our node+index overhead).

Both "light keeps full chain" and "medium keeps rewards" are **defaults, not laws**: each becomes
an explicit config flag so operators can trade disk for history later.

## Resource estimates (revised for the decisions)

| Profile | Mainnet disk | Mainnet RAM | CPU | Preprod disk | Preprod RAM | Sync |
|---|---|---|---|---|---|---|
| tiny (Kupo mode) | 25–45 GB (pruned chain window + UTxO) | 4 GB | 2 | **7.6 GB measured** (0.65 chunks + 6.9 ledger) | 2 GB | minutes (Mithril) |
| light | 270–300 GB (full chain + UTxO; no explorer index) | 6–8 GB | 2–4 | **~27 GB est.** (20 GB chain + 6.9 GB ledger) | 4 GB | minutes (Mithril) |
| medium | 450–600 GB (chain + tx/block + reward history) | 16 GB | 4–8 | **101 GB measured** (20 chain + 6.9 ledger + 74 explorer) | 8–12 GB | hours (Mithril + backfill) |
| archive | 700 GB–1 TB (db-sync-class depth) | 32–64 GB | 8+ | 130–170 GB | 12–16 GB | 1–3 days or snapshot + backfill |

Basis: Kupo README (220 GB unpruned / 12 GB pruned), db-sync README (mainnet Postgres 438 GB,
node 203 GB, ledger 10 GB, 64 GB RAM, 700 GB SSD), Mithril snapshot sizes (mainnet ~237 GB,
preprod ~20 GB), measured preprod `explorer.db` 74 GB. Mainnet Gerolamo numbers are extrapolated,
not yet measured — the plan's first archive measurement must replace them.

## Measured tiny run (preprod, 2026-12-03)

A copy of the preprod relay store (20 GB chunks + 6.9 GB LMDB ledger) started with
`indexProfile: tiny` pruned **6,464 chunks / 5,440,509 blocks below slot 139,622,400** and
**26,201 ledger history keys below epoch 325**, leaving **7.6 GB total**: 650 MB of chunks,
6.9 GB LMDB ledger, 868 KB SQLite. LMDB does not shrink its file on delete, so the ledger
dominates the footprint and bounds how small tiny can get on a snapshot-derived store.

## Light decision (2026-12-03)

`light` serves **tx-by-hash on demand** from the full block store and masks **indexed** history
(address transactions, asset history, metadata lookup) plus reward history. That keeps the
25–40 GB promise and avoids the 74 GB preprod explorer index; `medium`/`archive` keep
`indexedHistory: true`. Feature split implemented in slice 07.

## Live surface: Blockfrost WS and tx submit (2026-12-03)

- **REST submit**: `POST /api/v0/tx/submit` (Blockfrost shape) is part of every profile; nginx gives it
  its own stricter bucket (5 r/s, burst 10) because it is the expensive path.
- **Blockfrost WS**: `wss://<host>/api/ws` (public: `/preprod/ws` → API port 3050). JSON text frames:
  hello `{v,type:"hello",surface:"blockfrost",network,profile,topics}`; subscribe
  `{"op":"subscribe","topics":["blocks","mempool"]}` (aliases: blocks/confirmed_block→block,
  mempool_txs→mempool, tips→tip); events are the same `{v,type,data,ts}` frames the ops hub publishes.
  Only the streams that make sense over WS are exposed: confirmed blocks and mempool snapshots
  (history and address queries stay REST).
- **Isolation**: the N2N-over-WebSocket surface used by Gerolamino (`/ws-n2n`, `/n2n`,
  `/webrtc-n2n`, `/relay` → relay :3014) is a different upstream, path and nginx zone from the
  Blockfrost WS (API :3050). Blockfrost REST has its own 50 r/s + 20 conn/IP zone; N2N keeps
  8 conns/IP and 10 r/s. A WS flood on either cannot consume the other's quota.

## Architecture

- One binary, one `/api/v0/*` router. `indexProfile: "tiny" | "light" | "medium" | "archive"` in
  `config.json` (flag `--index-profile`). Docs label `tiny` as **Kupo mode**.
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

1. **Settings + capability doc**: `indexProfile` setting (four values), config docs, capability root,
   Blockfrost-shaped unsupported-path errors. Gate: route tests + settings docs.
2. **tiny (Kupo mode)**: prune chunks to the window, UTxO/address-only index, masked endpoints,
   measured disk on preprod.
3. **light**: explorer worker off/windowed, UTxO/address index, endpoints masked,
   measured disk on preprod vs the full explorer DB.
4. **medium**: full tx/block history + reward history on by default; measure preprod disk and
   `bun test` route conformance.
5. **archive**: backfill all history from chunks, no pruning, replace the estimate table with a
   measured run (preprod first).

Each phase is a harbor slice; acceptance must include a measured disk/RAM number, not an estimate.
