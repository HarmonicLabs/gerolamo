# Leios EB fetch — N2N `leios-fetch` (protocol 19) wire contract

Reference-only slice: this document fixes the wire format for a future N2N
client; no socket or `PeerClient` wiring is added here. `BlockApplication` still
gets EB transactions through its injected `opts.leios.fetchTxs` hook
(`src/consensus/BlockApplication.ts:17-20`, applied at `:86-96`).

## Protocol and tags

- `ref-gouroboros/protocol/leiosfetch/leiosfetch.go:26-27` declares
  `ProtocolName = "leios-fetch"`, `ProtocolId = 19`.
- `ref-gouroboros/protocol/leiosfetch/messages.go:30-39` defines message tags;
  `MsgBlockTxsRequest = 2` (`:32`) and `MsgBlockTxs = 3` (`:33`).

## CBOR shapes

- **Point** (`pcommon.Point`): a definite-length array, `[]` for origin or
  `[slot, hash]`; the non-origin hash must be 32 bytes
  (`ref-gouroboros/protocol/common/types.go:48-79`; marshal rule `:86`).
- **`MsgBlockTxsRequest`**: `[2, point, bitmaps]`
  (`ref-gouroboros/protocol/leiosfetch/messages.go:120-158`). `bitmaps` is a
  map from a 16-bit window offset to a 64-bit transaction bitmap (bit 63 is the
  first transaction in that 64-index window; CIP-0164), sorted by ascending
  offset. On the wire it is an **indefinite-length CBOR map**:
  `0xbf <uint16 key><uint64 value> ... 0xff` (`messages.go:143-147`,
  `encodeBlockTxBitmaps` `:161-181`). A definite-length map makes the IOG
  Leios prototype relay reject the request and reset the connection
  (`messages.go:143-147`).
- **`MsgBlockTxs`**: tag 3, two accepted reply shapes
  (`messages.go:184-249`):
  - Dingo form: `[3, tx_list]` (2-element message, `:255-265`).
  - Prototype form: `[3, point, bitmaps, tx_list]` (4-element message, `:266-279`),
    echoing the request's point and indefinite-length bitmaps
    (`messages.go:228-247`).
  - `tx_list` is an array of CBOR byte strings wrapping transaction CBOR
    ("CBOR-in-CBOR"), in bitmap order (`ref-dingo/ouroboros/tests_test.go:2584-2588`,
    `ref-dingo/ouroboros/leiosnotify.go:565-575`).
- The Haskell reference decoder additionally requires the request bitmaps map
  to be indefinite-length, rejects a zero bitmap value, and requires offsets
  to be strictly ascending (`ref-dingo/ouroboros/tests_test.go:2627`).

## Mux prerequisite (protocol 19)

`@harmoniclabs/ouroboros-miniprotocols-ts@0.0.6-dev0` does not know protocol 19:
`isMiniProtocolNum`/`isMiniProtocol` list only 0, 2–10 and `getInitialListeners`
seeds arrays only for enum keys. A `patches/@harmoniclabs%2Fouroboros-miniprotocols-ts@0.0.6-dev0.patch`
hunk adds `19` to both predicates and the listener map (`_a[19] = []`), so a
`Multiplexer.addEventListener(19, …)` / `mux.send(payload, { protocol: 19 })`
round-trips (`src/network/n2n/leiosMuxProtocol.test.ts`, loopback frame check).

## Dingo / gouroboros use in the references

- gouroboros client request: `Client.BlockTxsRequest(ctx, point, bitmaps)`
  sends `NewMsgBlockTxsRequest` and waits for the reply
  (`ref-gouroboros/protocol/leiosfetch/client.go:575-584`).
- Dingo notify path takes the client from `conn.LeiosFetch().Client`
  (`ref-dingo/ouroboros/leiosnotify.go:780-783`), calls `BlockTxsRequest` and
  asserts `*leiosfetch.MsgBlockTxs` (`:1516-1521`), then expands the response
  bitmap over `TxsRaw` (`:1527-1545`).
- Dingo stores the fetched list in its CBOR-in-CBOR wrapped form
  (`ref-dingo/database/leios.go:173-176`, `leiosnotify.go:565-575`).
- Ledger side uses EB references while applying blocks:
  `ensureReferencedEndorserBlocks` (`ref-dingo/ledger/leios_apply.go:503`),
  `awaitEndorserBlocks` (`:835`), and `leiosEndorserBlockForApply` (`:1369`).

## Codec in this repo

- `src/network/n2n/leiosFetchCodec.ts`: pure CBOR encode/decode.
  - `encodeMsgBlockTxsRequest(point, bitmaps)` emits indefinite (sorted) maps;
    `decodeMsgBlockTxsRequest(bytes)` validates `[2, point, bitmaps]`.
  - `encodeMsgBlockTxs(txs)` emits `[3, tx_list]`;
    `encodeMsgBlockTxsFull(point, bitmaps, txs)` emits
    `[3, point, bitmaps, tx_list]`; `decodeMsgBlockTxs(bytes)` accepts both.
- Manifest half of protocol 19 (same file): `encodeMsgBlockRequest(point)` emits
  `[0, point]`; `decodeMsgBlockRequest(bytes)` validates it (`820080` for origin,
  `820082193039582001…` for a non-origin point). `encodeMsgBlock(manifestRaw)`
  emits `[1, <manifest raw CBOR>]` — the manifest is embedded raw CBOR, not a
  byte string (gouroboros `NewMsgBlock(cbor.RawMessage)` → `StructAsArray`);
  `decodeMsgBlock(bytes)` accepts definite `82 01 …` and indefinite `9f 01 … ff`
  and returns the exact manifest bytes.
- `src/network/n2n/leiosFetchCodec.test.ts`: pins the request hex, indefinite
  map framing, origin point, both reply shapes, an indefinite `tx_list`, and the
  manifest request/reply round-trips + rejections (wrong tag, extra elements,
  trailing bytes).
- `src/network/n2n/leiosFetchClient.ts`: `LeiosFetchClient` (initiator, protocol 19)
  on an existing `Multiplexer` — serialized request queue, timeout (default 30 s),
  segment reassembly until a complete CBOR item; `fetchManifest(point)` and
  `fetchTxs(point, bitmaps)`. Wired into `PeerClient` as `leiosFetchClient`
  (constructed on `initiatorMux`, closed in `terminate`). Tests:
  `src/network/n2n/leiosFetchClient.test.ts` loopback responder (chunked manifest,
  chunked txs, queue + timeout). Still not wired into `ConsensusOrchestratooor`
  as `opts.leios.fetchTxs` / no EB cache yet.
