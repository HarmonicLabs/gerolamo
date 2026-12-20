# Leios EB fetch — N2N `leios-fetch` (protocol 19), 2026w51 wire

Status 2026-12-20: wired into `PeerClient` and `ConsensusOrchestratooor` and verified live on
Musashi (2026w51 generation, `systemStart 2026-12-18T00:00:00Z`, bootstrap
`leios-node.play.dev.cardano.org:3001`, magic 164). The old prototype wire below was what produced
`leios-fetch client closed`: the w51 node decodes `[0, point]` as `MsgDone` and resets.

## Current messages (cardano-blueprint / CIP-0164, 2026w51)

```
msgDone                 = [0]
msgLeiosBlockRequest    = [1, point]
msgLeiosBlock           = [2, #6.24(bytes .cbor eb_references)]
msgLeiosBlockTxsRequest = [3, point, txs_bitmap]
msgLeiosBlockTxs        = [4, [ #6.24(bytes .cbor dijkstra.block_transaction) ]]
point                   = [base.slotno, eb_hash]           ; announcing RB slot, announcement hash
txs_bitmap              = { + uint .size 2 => bytes .size 8 } ; definite map, ascending offsets, non-zero chunks
```

- `eb_references` is the manifest announced in the header: tx order (NOT hash-sorted); its byte
  length = announcement size, its blake2b-256 = announcement hash.
- Bitmaps are MSB-first per 64-tx window (bit 63 = first tx of the window) carried as 8-byte byte
  strings, not uint64 integers.
- `MsgLeiosBlock` / `MsgLeiosBlockTxs` payloads are CBOR-in-CBOR (`#6.24`).
- The old prototype tags (0=BlockRequest, 1=Block embedded raw manifest, 2/3 Txs, indefinite
  bitmaps) are gone; see `ref-gouroboros` only as history.

## Handshake version

The node runs leios-notify (18) and leios-fetch (19) only on connections negotiated at
`NodeToNodeV_16` or later (ouroboros-consensus PR #2403/#2416). On 2026w51:

- v16 version data is the 4-field shape `[magic, initiatorOnlyDiffusionMode, peerSharing, query]`.
  Sending the Peras flag as a 5th field at v16 is refused (`invalid encoding for perasSupport
  given the version NodeToNodeV_16`); the Peras flag (`perasSupport` bool, false here) belongs to
  v17's 5-field data.
- `src/network/n2n/proposeVersionTable.ts` builds the 7..16 table (v16 4-field);
  `PeerClient.handShakePeer()` proposes it.
- `@harmoniclabs/ouroboros-miniprotocols-ts` `isVersionTableMap` tested `Object.keys` (strings)
  with `isExtendedVersionNumber` (number-only), so `propose(customTable)` fell through to the
  VersionData constructor and threw `invalid networkMagic`. The repo patch file now accepts
  numeric-string keys of `VersionData` instances
  (`patches/@harmoniclabs%2Fouroboros-miniprotocols-ts@0.0.6-dev0.patch`).

## Repo files

- `src/network/n2n/leiosFetchCodec.ts` — `encode/decodeMsgBlockRequest` (`[1, point]`),
  `encode/decodeMsgBlock` (`[2, #6.24(manifest)]`), `encode/decodeMsgBlockTxsRequest`
  (`[3, point, definite 8-byte bitmap map]`), `encode/decodeMsgBlockTxs` (`[4, [tag24(tx)]]`).
  `LeiosPoint` is always `[slot, hash32]` (no origin form).
- `src/network/n2n/leiosFetchClient.ts` — `LeiosFetchClient` initiator on an existing Multiplexer:
  serialized queue, 30 s default timeout, segment reassembly; `fetchManifest(point)` and
  `fetchTxs(point, bitmaps)`. Wired into `PeerClient` as `leiosFetchClient` and closed in `terminate`.
- `src/consensus/leiosEbFetcher.ts` — `createLeiosEbFetcher({ peers })` loops hot peers: manifest
  -> references count -> all tx windows -> decode block-format `DijkstraTx`
  (`DijkstraTx.fromBlockTransactionCborObj`, `is_valid=false` allowed) -> closure from the wire
  manifest `DijkstraEndorserBlock.fromCbor(manifestRaw, txs)` -> hash/size check against the
  announcement -> LRU cache by EB hash.
- `src/consensus/BlockApplication.ts` — on a certifying RB (`leiosCertificate != null`):
  parent announcement (`ebAnnouncement` of the parent RB, point `(announcing slot, announcement
  hash)`) -> `opts.leios.fetchTxs` -> `LeiosEbClosure` (`hash`, `size`, `transactions`) ->
  closure txs applied under the RB hash/slot with `validateNone`, before the RB's own txs.
- `src/consensus/ConsensusOrchestratooor.ts` — `leiosFetcher = createLeiosEbFetcher(...)` passed as
  `opts.leios.fetchTxs`; rules-ahead overlays stop across a certifying RB (its closure is fetched
  at apply time), so blocks after it are evaluated inline against the DB.
- `src/network/n2n/leiosMuxProtocol.test.ts`, `leiosFetchCodec.test.ts`,
  `leiosFetchClient.test.ts`, `proposeVersionTable.test.ts`,
  `src/consensus/leiosEbFetcher.test.ts`, `src/consensus/BlockApplication.leios.test.ts`.

## Manifest order (do not sort)

`DijkstraEndorserBlock.fromTransactions` sorts references by tx hash and hashes that, which
differs from the producer's announcement (`00fbd210…` vs `ed0bb8cf…` for the EB at slot 44,659).
The wire manifest is authoritative: parse it with `DijkstraEndorserBlock.fromCbor(manifestRaw, txs)`
(order preserved; constructor validates refs against the txs).

## Live evidence (2026-12-20 UTC)

- `handshake accepted v16/v17` against live Musashi peers.
- Fresh EB at slot 197,279 (`c9d5f207…b3d`, 408 B) manifest returned in 46 ms after a 45 s wait for
  the peer's LeiosDB; historical EB at slot 44,659 (`ed0bb8cf…` 2222 B, 60 refs) manifest returned
  in 49 ms.
- Node `musashi-run11j` applied certifying RB 44,682 with the 60-tx closure, then 1,499 blocks to
  75,856; halted at 77,104 on `plutus phase 2 ValidationTagMismatch: redeemer 1:0 (V4)
  unListData: not a list` (ledger rules issue, not EB fetch).
