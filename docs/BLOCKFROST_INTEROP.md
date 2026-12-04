# Blockfrost interop: Gravity DEX against Gerolamo (preprod)

Date: 2026-12-03. Endpoint under test: `https://n2n.onchainapps.io/preprod/api/v0`
(medium profile, image `5d3d2a71`). Client: Gravity's own dev probe
(`website-gravity-dex/src/dev/poolProbe.ts`) with only the backend URL swapped, plus
`@harmoniclabs/blockfrost-pluts` directly.

## Result

Gravity's read path works against Gerolamo:

| Call | Result |
|---|---|
| `blockfrost.getProtocolParameters()` | 87 keys, parsed |
| `getChainTip()` | slot/height parsed |
| `addressesUtxos()` | returns UTxOs (404 for never-seen address is tolerated the way Gravity's provider does) |
| `addressAssetUtxos()` (`/addresses/{a}/utxos/{unit}`) | 200, filtered to the unit |
| `addressTxsWithTime` (`/addresses/{a}/transactions?order=desc&count=50`) | 200, Blockfrost rows |
| `isStakeAddressRegistered` (`/accounts/{stake}`) | fresh stake → **404** (unregistered), appeared stake → 200 with `registered:false` |
| Gravity `resolvePoolForPair` + `pool.state()` | **live pools resolved and decoded**: ADA/`789cb872…` → epoch 48, reserves 60,093,469,881 / 11,434,463,420; ADA/`899e46d6…` → epoch 553 |

## Client configuration for Gravity

```ts
new BlockfrostPluts({
  projectId: "preprod" + <any 33 chars>,   // format-valid fake; Gerolamo has no key auth
  customBackend: "https://n2n.onchainapps.io/preprod/api/v0", // verbatim, includes /api/v0
});
```

- `customBackend` is used verbatim (no `/api/v0` is appended), unlike the old ryo host which
  served at the root.
- The site's `GravityWsProvider` pool-utxo overlay is a different protocol; keep `--no-ws`
  when testing reads against Gerolamo, or point it at its own backend.

## Known limits

- Raw `BlockfrostPluts` throws on `/addresses/{a}/utxos` 404; Gravity's own provider maps
  `Not Found` to `[]`. Not a Gerolamo deviation — keep the wrapper.
- UTxOs carrying a **native timelock reference script** cannot be resolved by
  `BlockfrostPluts` (`/scripts/{hash}/cbor` returns `{cbor:null}` for native scripts, as
  Blockfrost does). Plutus reference scripts resolve (`type: plutusV2` + CBOR verified).
- Gravity's write path (submit) was not exercised end to end; only the malformed-CBOR 400
  shape is covered by the smoke test.
