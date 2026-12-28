# Leios endorser-block certified closure (Musashi, protocol 12)

## Problem

Musashi sync stalls at RB slot 259,281 because its input `52d502fa481e…` is an output
of RB 259,272 (`leiosCertificate` present, 0 body txs). That output is produced by the
*certified closure*: the endorser block (EB) announced by 259,272's parent RB 259,245
(announcement hash `eb3894af44854c5d…`, size 704 bytes).

## References / wire model (gouroboros + Dingo)

- `DijkstraHeaderBody.ebAnnouncement = { hash, size }` is the blake2b-256 and byte
  length of the canonical `eb_references` omap (`DijkstraEbReferences`): entries are
  `hash32 -> uint32` where the key is the hash of the complete **block-format**
  transaction (body + witnesses + validity flag) and the value is its byte size.
  The announcement is only the manifest; the transaction bytes travel separately.
  `DijkstraEndorserBlock` in ledger-ts pairs `references` with `transactions` and
  recomputes/validates the announcement via `DijkstraEndorserBlock.fromTransactions`.
- Dingo `ledger/leios_apply.go` + `ledger/state.go` (around `leiosEndorserBlockForApply`,
  `leiosCertifiedAnnouncementFromParent`, `requiredCertifiedEndorserBlocks`): on the
  Haskell-conformant Musashi path only the **certified closure** is applied. At a
  certifying RB, the EB announced by its **parent** header is applied *before* the RB's
  own transactions, under the RB point (block hash/slot), with `ValidateNone`
  (transactions folded without re-validation; a missing consumed input is a no-op).
  An RB's own announcement is never applied at its own RB. A missing EB / announcement
  for a certified block is mandatory: Dingo errors rather than committing the cert RB
  without its closure.
- N2N protocols (gouroboros): `leios-notify` = protocol **18** (message types
  NotificationRequestNext, BlockAnnouncement, BlockOffer, BlockTxsOffer, VotesOffer,
  …, Done) and `leios-fetch` = protocol **19** (`MsgBlockRequest` type 0 = point ->
  `MsgBlock` type 1 = manifest raw bytes; `MsgBlockTxsRequest` type 2 = point +
  bitmaps map `uint16 -> uint64` per CIP-0164 -> `MsgBlockTxs` type 3 = CBOR-in-CBOR raw
  tx list; plus Votes/BlockRange variants). Dingo requests the manifest and then the
  txs, gating the tx fetch on the peer's `MsgBlockTxsOffer` because the prototype relay
  resets connections on an early `MsgBlockTxsRequest`; EB manifest + txs are persisted
  keyed by EB hash.

## Gerolamo today

- Existing N2N code (`src/network/PeerClient.ts`, `src/network/n2n/*`) speaks
  handshake, ChainSync, BlockFetch, KeepAlive, PeerSharing, TxSubmission and the light
  query extension; it has **no** `leios-notify` (18) or `leios-fetch` (19) mini-protocol
  client/responder and no EB manifest/tx store. Dingo-side EB bytes are therefore not
  requestable from Gerolamo yet.
- Ledger types already expose `DijkstraBlock.leiosCertificate` and
  `DijkstraHeaderBody.ebAnnouncement`; `DijkstraEndorserBlock` can build/verify the
  manifest from fetched `DijkstraTx[]`.
- `src/consensus/BlockApplication.ts` previously had no Leios branch, so the EB's
  outputs never entered the UTxO.

## Implemented in this change

- `BlockApplication.applyBlock`: when `block.leiosCertificate != null`, resolves the
  parent header's `ebAnnouncement` (from `opts.leios.parentAnnouncement` when supplied,
  otherwise from the block store by `prevHash`), fetches the EB transactions through
  `opts.leios.fetchTxs`, rebuilds `DijkstraEndorserBlock` and checks its announcement
  hash/size against the parent header, then folds the EB transaction bodies before the
  RB's own transactions under the RB block hash/slot with `TxIndexCtx.validateNone`.
  `validateNone` skips strict input-presence/known-row checks so missing consumed
  inputs are a no-op while produced outputs still land in UTxO.
- Missing announcement, unavailable EB (nil fetcher), or announcement mismatch logs an
  error and throws **before** applying anything, so no partial closure is written.
- Progress since: the protocol-19 wire codec (manifest + txs) and `LeiosFetchClient`
  are in place (`src/network/n2n/leiosFetchCodec.ts`, `leiosFetchClient.ts`, wired
  into `PeerClient`), but the default `noLeiosEbFetcher` still returns `null`, there
  is no local EB cache, and `ConsensusOrchestratooor`/`state/legacy.ts` do not pass
  a real `opts.leios.fetchTxs` yet (`shortcut:` comment in `BlockApplication.ts`). Next
  step: add leios-fetch protocol 19 to the N2N client, fetch `MsgBlock` manifest then
  `MsgBlockTxs` (bitmap all entries, gated on `MsgBlockTxsOffer`), persist EB
  manifest/txs keyed by hash, and pass a real `opts.leios.fetchTxs` (wired through
  `ConsensusOrchestratooor` and `state/legacy.ts`).
