# Midnight node support: a db-sync subset from Gerolamo

Status: research, 2026-12-18. Target: Gerolamo `8156b5d` serving midnight-node 2.1.101 / 2.1.300
the way [ODATANO/NIGHTSYNC](https://github.com/ODATANO/NIGHTSYNC) (0.2.0) does, without cardano-db-sync.

NIGHTSYNC fills a Postgres with the slice of the cardano-db-sync 13.7 schema that midnight-node reads
([`sql/schema.sql`](https://raw.githubusercontent.com/ODATANO/NIGHTSYNC/main/sql/schema.sql)) from Ogmios 7
plus a one-off Mithril/bootstrap step. The node runs unchanged with
`DB_SYNC_POSTGRES_CONNECTION_STRING` pointing at that database. Mainnet shrinks from 590 GB (db-sync)
to 9.0 GB; 1.83 M blocks catch up in ~6.5 h on 14 cores. The same premise fits Gerolamo: it already has
the full chain, the ledger state, nonces and stake snapshots, and no Postgres dependency in the product.

`README.md:397` and `PLAN_DINGO_PARITY.md:25` keep Postgres backends and Midnight out of the core scope.
Treat this as an optional sidecar (`gerolamo midnight-sync`), not a new storage backend for the node.

## 1. What midnight-node reads

Only these tables/columns are read (from `sql/schema.sql`; db-sync names and types, unused columns dropped):

| Table | Columns the node uses | Rows NIGHTSYNC keeps |
|---|---|---|
| `block` | `id, hash, epoch_no, slot_no, block_no, time, tx_count` | every block from the start point (after Byron) |
| `tx` | `id, hash, block_id, block_index` | every transaction from the start point |
| `tx_out` | `id, tx_id, index, address, data_hash, consumed_by_tx_id` | outputs at a watched address or with an asset of a watched policy; unwatched outputs spent by a kept tx's input list as placeholder rows with empty `address` |
| `tx_in` | `id, tx_in_id, tx_out_id, tx_out_index` | inputs spending watched outputs, plus full input lists of txs that create watched outputs |
| `multi_asset` | `id, policy, name` | asset identifiers referenced by kept outputs |
| `ma_tx_out` | `id, quantity, tx_out_id, ident` | all assets of kept outputs |
| `datum` | `id, hash, tx_id, value(jsonb), bytes` | datums for kept outputs' `data_hash` (bytes + JSON) |
| `tx_metadata` | `id, key, json, bytes, tx_id` | metadata of txs creating or spending kept outputs |
| `pool_hash` | `id, hash_raw` | pools referenced by `epoch_stake` |
| `epoch_stake` | `id, pool_id, amount, epoch_no` | per-pool stake per epoch (pools with 0 stake omitted) |
| `epoch_param` | `id, epoch_no, max_tx_size, nonce` | per-epoch nonce and `max_tx_size` |

NIGHTSYNC adds two private tables the node never reads: `nightsync_state` (start point, watch list,
epoch metadata) and `nightsync_watched_utxo` (unspent watched outputs matched against new blocks),
plus `nightsync_synthetic_tx` for placeholder rows from before the start point. Row ids follow chain
order (the node bounds some queries by id range). `tx_out.consumed_by_tx_id` stays empty as in db-sync's
default settings; the node reads `tx_in`. `tx_out.address` is a btree (placeholder rows share an empty
address, which slows db-sync's hash index). The writer role owns the tables, the node gets a read-only
role and requires TLS (`sslmode=require`); `docker/initdb/10-nightsync.sh` and `docker/make-cert.sh`
are the reference setup.

The watched addresses/policies are not static config: they come from the Midnight node's own runtime
via JSON-RPC `state_call` (`CNightObservationApi_get_mapping_validator_address`,
`CNightObservationApi_get_cnight_token_identifier`, `FederatedAuthorityObservationApi_get_{council,technical_committee}_{address,policy_id}`,
`SessionValidatorManagementApi_get_main_chain_scripts`, `TokenBridgeIDPRuntimeApi_get_main_chain_scripts`;
`src/watch.ts`). An empty database scans the list across the node's history, so it needs an archive
node; at the tip NIGHTSYNC reads it every `NIGHTSYNC_WATCH_STEP` Midnight blocks and rebuilds when a
new entry appears.

## 2. NIGHTSYNC from Ogmios vs what Gerolamo already has

| Data | NIGHTSYNC source | Gerolamo today | Gap |
|---|---|---|---|
| Blocks | Ogmios `blocks` (all blocks from start) | `src/storage/blockStore.ts` chunk store + volatile, raw `[era, block]` from genesis; `src/storage/chunkFormat.ts` indices | decode header/body; derive `block_no`, `time`, `epoch_no`, `tx_count`; no Midnight-shaped table |
| Transactions | Ogmios blocks | `src/db/minibf/blockFacts.ts` decodes fee, inputs, outputs, mints, certs, metadata, scripts, datums from stored bytes; `mb_tx` SQLite when explorer index is on | no `tx` table in the core store; either decode on replay or read/populate `mb_*` |
| Outputs, assets, watched address/policy | Ogmios tx outputs + watch list | Ledger LMDB `utxo`/`utxo_addr`/`utxo_idx` (`src/ledger/utxoStore.ts`, `utxoIndex.ts`); `tx_out` JSON has address, assets, datum hash/inline; `mb_tx_out` + `mb_tx_out_asset`/`mb_mint` for history | LMDB is current UTxO only: historical outputs and spends need chain replay or the explorer SQLite history (`archive` profile); watch match must be applied while scanning |
| Inputs / spent rows | Ogmios block inputs; placeholder outputs for unwatched inputs | `mb_tx_in` and `mb_tx_out.spent_by_tx`/`spent_at_slot`; block facts inputs; ledger diffs carry spent UTxOs | same history/profile question; need synthetic placeholder tx ids for pre-start spends |
| Datums | Ogmios CBOR (`--include-metadata-cbor`), datum hash resolution in kept outputs | `blockFacts.ts` decodes witness/output datums; `mb_datum(hash, bytes, first_slot)`; `utxoIndex` datum-hash index; inline datum kept in `tx_out` JSON | db-sync `datum.value` jsonb conversion and hash resolution order; historical datum bytes require block decode or `mb_datum` |
| Metadata | Ogmios CBOR only (JSON drops byte fields) | `blockFacts.ts` metadata; `mb_tx_meta.cbor` BLOB; `mb_tx_meta` stores original bytes | convert CBOR to db-sync-style JSON (null for control chars except tab/LF/CR, nesting >2000; NIGHTSYNC `src/cbor-json.ts`) |
| Epoch params (`max_tx_size`) | Ogmios current epoch + `networks/<network>.json` / Mithril bootstrap; carry forward, stop on parameter proposals | `src/ledger/govStore.ts` `epoch_params` (`u32 epoch -> {params, source}`), `max_tx_size` in params; `src/consensus/epochParams.ts` parser; governance proposal tracking | map JSON key/type, fill from epochs missing in bootstrap; no `epoch_param` table today |
| Epoch nonces | Ogmios current nonce + computed UPDN/TICKN from blocks; state stored with blocks; era change resets state and takes node's tip state | `src/utils/nonceEvolver.ts` (UPDN/TICKN, verified vs preprod epochs 4–7 and Conway freeze window), `nonceReplay.ts` replays stored headers, `govStore.nonces` rows (`nonceHex, source, evolving/candidate/start*`) | expose per-epoch `nonce` rows in chain order; pre-start/bootstrap nonce for non-Conway eras/network start still needs a bootstrap file or node check |
| Pool stake per epoch | Ogmios current stake snapshot for next epoch + Mithril `bootstrap` (Mithril stake at end of epoch E is db-sync epoch E+2); requires tip run every epoch | `src/ledger/stakeStore.ts` `snap_pool` (`takenAt, poolId -> stake`), `snap_totals`, `snap_pool_meta`, `snap_pparams`; per-epoch snapshots from genesis (retention per profile) | align `takenAt` to db-sync `epoch_no` (+2 convention, verify in M0), omit 0-stake pools (`snap_pool_zero`), bootstrap where snapshots are pruned |
| Watch list | Midnight node RPC `state_call`, sampled across history / every 2000 Midnight blocks at tip | none (Gerolamo is not a Midnight node) | new `src/midnight/watchList.ts` RPC client, state table, new-entry detection + rebuild trigger |
| Health | newest block lag > max minutes; epoch between first block and newest+1 without stake | block store tip + clock; no Midnight health concept | new health query/command; no DB writer today |

Gerolamo's structural advantage: nonces are already derived in-process from stored headers and the ledger
already has snapshots and protocol params, so the writer does not need Ogmios or Mithril at all once a
network bootstrap file (start point, old nonces, old `maxTxSize`) is supplied.

## 3. Architecture options

**A — Gerolamo writer into the subset Postgres schema (recommended).**
`gerolamo midnight-sync` sidecar reads `BlockStore` (raw blocks), `LedgerStore` (UTxO/address/assets,
epoch params, nonces, stake snapshots), and optionally the explorer SQLite (`mb_*`) for history; writes
the `schema.sql` tables plus NIGHTSYNC-like state tables into a Postgres chosen by
`GEROLAMO_MIDNIGHT_DATABASE_URL`. No Ogmios, no db-sync, no change to midnight-node. Postgres is an
optional sidecar deployment, preserving the local-SQLite product stance. Reuse `blockFacts.ts`,
`utxoIndex.ts`, `govStore.ts`, `stakeStore.ts`, `nonceEvolver.ts`, `nonceReplay.ts`; keep ids in chain
order and handle volatile rollbacks by rebuilding the affected chain tail range.

**B — Ogmios 7-compatible WebSocket (query + blocks) so unmodified NIGHTSYNC runs.**
Gerolamo serves `Query`/blocks/tip/metadata-cbor in Ogmios JSON shapes over WS; NIGHTSYNC (with its
watch-list/RPC still pointed at Midnight) writes Postgres. Lowest Midnight-specific code, but high
protocol surface: every Ogmios response shape, metadata CBOR extension, current nonce/maxTxSize/stake
snapshot, rollback semantics, and exact NIGHTSYNC assumptions. Risk of version drift with Ogmios 7;
still requires Postgres and NIGHTSYNC in the stack, so integration is not self-contained.

**C — Hybrid: Gerolamo feeds a small db-sync-subset SQLite/Postgres via a new API.**
Either a narrow new Gerolamo HTTP/RPC API exposing watched outputs/epochs that a thin sidecar turns into
Postgres, or an intermediate SQLite subset (e.g. `midnight_*` tables next to `mb_*`) exported to Postgres.
Useful if other consumers want the projection, but midnight-node cannot read SQLite directly, so this is
mostly an internal staging step of A unless a separate API is wanted. Lowest lock-in, extra moving parts.

| Option | New code | Risk | Leftover dependency | Fit |
|---|---|---|---|---|
| A sidecar writer | Postgres writer + source adapters + watch-list RPC | medium: history/profile gaps, reorgs, id/order fidelity | Postgres (sidecar only) | best for Gerolamo; drop-in db-sync-lite |
| B Ogmios WS | Ogmios 7 server + WS framing/schema | high: full Ogmios compat, drift, subtle shape bugs | NIGHTSYNC + Postgres + Midnight RPC | best if NIGHTSYNC must stay unmodified |
| C hybrid/API+SQLite | projection/API + exporter | low-medium: extra layer, still needs Postgres writer | Postgres + sidecar | staging convenience, not a node path |

Data gaps common to all options: history only exists fully if the Gerolamo profile keeps the chunk store
and/or explorer SQLite (tiny/light prune or omit history); start point after Byron and placeholder
synthetic tx ids; datum hash resolution order; stake snapshot offset and 0-stake omission; nonce state
across era boundaries/bootstrap; metadata CBOR-to-JSON fidelity; midnight-node TLS and read-only role;
watch-list changes requiring rebuild (and missed entries between polls).

## 4. Why it matters for Cardano/Midnight

NIGHTSYNC proved Midnight can follow Cardano from a 9 GB Postgres instead of a 590 GB db-sync, but it
still needs an Ogmios 7 process plus a Midnight RPC for the watch list and a Mithril/bootstrap step.
Gerolamo already has the Ogmios-equivalent chain and ledger data in-process (blocks, full UTxO/ledger,
epoch parameters, computed nonces, stake snapshots). A `gerolamo midnight-sync` sidecar makes Gerolamo a
drop-in db-sync-lite for Midnight: one binary and its data directory feeding Midnight's unchanged SQL
contract, lower disk/RAM, no Ogmios/db-sync/Mithril runtime dependency, and an integration story for
Cardano+Midnight operators. The cost is one optional Postgres writer, not a Postgres backend for the
Cardano node itself.

## 5. Milestones, touch points, open questions

- **M0 — research/schema lock (1–2 days).** Pin midnight-node 2.1.101/2.1.300 expectations on
  preview/preprod: exact `schema.sql` columns, watch-list RPC methods, start point, id/ordering rules
  (`nightsync_synthetic_tx`), db-sync JSON metadata + datum rules, epoch_stake offset/takenAt, nonce
  bootstrap. Lock fixtures and comparison queries from NIGHTSYNC `scripts/compare-dbsync.sh`.
- **M1 — sidecar core (3–5 days).** New `src/midnight/` module: `schema.ts`/`schema.sql` + Postgres
  writer, source adapters over `BlockStore`/`LedgerStore`/explorer SQLite, watched-output matching with
  `nightsync_watched_utxo`-style unspent index, placeholder rows and synthetic ids, rollback handling.
  Register `midnight-sync` in `src/cli.ts`; settings in `src/config/settings.ts` (optional DB URL, role/TLS).
  Verify preview blocks/txs/outputs/assets/inputs against `mb_*` and db-sync fixtures.
- **M2 — epoch state and watch list (3–5 days).** `epoch_param` (`max_tx_size` from `govStore`,
  `nonce` from `govStore.nonces`/`NonceEvolver`/`nonceReplay`), `epoch_stake` from `stakeStore.snap_pool`
  with 0-stake omission and missing-profile bootstrap, `pool_hash` mapping; `watchList.ts` Midnight RPC
  client, state table, polling + rebuild; `health` command; TLS/read-only initdb and compose docs.
- **M3 — verification (2–4 days).** Run midnight-node 2.1.101/2.1.300 on preview and preprod against
  the Gerolamo SQL database; port/run the semantics of `scripts/compare-dbsync.sh` against a db-sync
  database (blocks, txs, watched assets/addresses, inputs, datums, epoch_param, stake > 0, metadata);
  require zero differences on the range; document known accepted limits; mainnet smoke only if asked.

Estimated total: ~2–3 engineer-weeks (8–16 focused days), excluding ongoing midnight-node beta churn.

Concrete touch points: `src/midnight/` (new), `src/cli.ts` command, `src/config/settings.ts` optional
sidecar settings, `docker/` init/role/cert examples, `docs/` runbook; reuse `src/storage/blockStore.ts`,
`src/db/minibf/blockFacts.ts`, `src/db/minibf/schema.ts` (`mb_*`), `src/ledger/utxoStore.ts`,
`utxoIndex.ts`, `stakeStore.ts`, `govStore.ts`, `src/consensus/epochParams.ts`,
`src/utils/nonceEvolver.ts`, `nonceReplay.ts`.

Open questions: whether the first release targets preview/preprod only or mainnet; whether to read history
from `mb_*` (archive profile) or rescan chunks; exact db-sync id assignment for pre-start spends and
synthetic tx rows; metadata JSON control-char/depth fidelity vs db-sync; datum-hash resolution when the
datum tx precedes the output (accepted NIGHTSYNC limit — copy or fix?); stake snapshot retention in
light/medium profiles and the `takenAt -> epoch_no` offset; nonce state at non-Conway era boundaries and
network bootstrap files; Midnight RPC archive requirements and runtime API version differences; whether
an optional Postgres sidecar is acceptable despite the README's "no Postgres backend" stance.
