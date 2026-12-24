# 31-ogmios-n2c — issue #31: relay compatibility with Ogmios 7 and indexers

> One slice = one branch = one PR. If you cannot fill `Acceptance` and `Files`, this is not a slice.

**Status:** claimed
**Size:** M
**Depends on:** HarmonicLabs/gerolamo#31 (reporter xyq384b)

## Task

Fix the five relay defects reported against `master` ce21df4:

1. Mithril bootstrap fails on cardano-node 11.2 snapshot shapes (`nesDecoder.ts`): three-item
   `ext` / three-item `shelleyLedgerState`, pool BLS key list after the VRF hash, phase-split
   stake snapshots wrapped once more.
2. N2C LocalChainSync serves header bytes and slot-as-blockNo (`LocalChainSyncHost` /
   `GerolamoChainDb`); it must serve whole blocks from the chunk store with dense block numbers.
3. AwaitReply pipelining: at most one `AwaitReply` outstanding on ChainSync; pipelined
   `RequestNext`s wait their turn (`N2NChainSyncHost`, and LocalChainSync on the same host).
4. A snapshot import drops the constitution anchor URL: `importLmdb.ts` must write
   `putConstitutionAnchor({ url, hash })` next to `putState`.
5. `chainDepState` replays headers from the epoch's first slot after a snapshot import: start
   after `startSlot` and keep `startLabHex` (`lsq/queries.ts`).

## Acceptance

1. `bun x tsc --noEmit -p tsconfig.json` clean; `harbor gate gerolamo` passes.
2. Snapshot decode + import of the current preprod 11.2.4 Mithril ledger state succeeds, and the
   imported `gov_constitution_anchor` holds `{ url, hash }`; `chainDepState` (query 13) after a
   snapshot import replays only blocks after `startSlot`.
3. Unit tests: `src/mithril/nesDecoder.test.ts`, `src/mithril/importLmdb.test.ts`,
   `src/network/n2n/N2NChainSyncHost.test.ts`, `src/network/n2c/LocalBlockSource.test.ts`,
   `src/network/n2c/lsq/chainDepSnapshot.test.ts` and all of `./src/network/n2c`,
   `./src/network/n2n`, `./src/mithril` green.
4. N2C FindIntersect finds (no crash), RequestNext answers RollBackward then whole-block
   `#6.24` RollForward payloads with header block numbers, and tip waits with one AwaitReply.
5. Both old (11.0.x) and 11.2 shapes remain readable; non-empty 11.2 BLS key lists fail loudly.

## Files

- **May modify:** `src/mithril/nesDecoder.ts`, `src/mithril/importLmdb.ts`,
  `src/network/n2c/N2CServer.ts`, `src/network/n2c/LocalBlockSource.ts`,
  `src/network/n2c/LocalChainSyncHost.ts`, `src/network/n2c/lsq/queries.ts`,
  `src/network/n2n/ChunkRelayChainStore.ts`, `src/network/n2n/N2NChainSyncHost.ts`,
  `src/storage/nodeBlockStore.ts`, and the matching `*.test.ts` files.
- **Must not touch:** `src/config/{preprod,preview,mainnet,devnet}/`, `docs/parity/`.

## Gate

`harbor gate gerolamo` (typecheck + consensus rules) plus the tests listed above.
