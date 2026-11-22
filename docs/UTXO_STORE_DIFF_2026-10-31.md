# UTxO store diff at preview slot 124,491,733 (2026-10-31 compare)

Source: `gerolamo-preview-genesis3037/logs/store-compare-3036.json`, 3036 = Mithril-snapshot-imported
store, 3037 = from-genesis store, pinned at slot 124,491,733 hash `c018ca42…`.

## Counts (utxo)

| side | count | same | differ | onlyA | onlyB |
|---|---|---|---|---|---|
| `utxo` | 3036 **3,145,629** / 3037 **3,145,625** | 3,145,596 | **29** | **4** (3036 only) | 0 |
| `utxo_addr` | same keys | 3,145,625 | **0** | 4 | 0 |

`utxo_addr` agreeing on every shared key means the address-level projection is identical; the 29
are value-row differences, not missing or extra UTxOs (the 4 one-sided keys are 3036-only).

## What the five sampled diffs show

All five keep the same address and the same lovelace amount. The visible difference is the
value-map **form** in `assets`:

- 3036 (snapshot import): `"assets": { "": { "": "6000000" }, "<policy>": { … } }` — lovelace
  also encoded as a native asset under the empty policy
- 3037 (from genesis): `"assets": { "<policy>": { … } }` — no empty-policy entry

`canonicalValue("utxo")` deletes `j.assets[""]` and can re-encode such a row back to the genesis
form (verified with a synthetic `encodeRow` pair: canonical bytes equal). So visibility alone does
not explain the 29: the remaining difference sits beyond the 160-character sample truncation
(asset maps, collateral/return fields, datum bytes) or in rows whose `encodeRow` input the
canonicaliser cannot rebuild.

## Status of the investigation

- The four one-sided keys and the exact 29 values **cannot be re-extracted from the stores today**:
  both moved past the compare point (3036 anchor 124,942,719; 3037 anchor 126,753,447) and their
  windows no longer overlap (`heldBlocks` windows: 3036 124.94–124.95 M, 3037 126.75–126.76 M).
  Other local stores (`ledger-3036-copy` 124.15–124.16 M, `import-test` 122.32 M, `mithril` 125.04–125.05 M)
  also miss the point.
- To finish it: pin both stores at one block again — re-import 3036 or a fresh preview genesis
  sync — then run the dump below (temporary script, from the repo root):

```ts
// scan both pinned utxo dbs; print DIFF with describeEntry of both sides + ONLY-A/B keys
```
- Known family: the empty-policy lovelace form and drep_stake zero rows (2 differing, 120 only in
  3036, all `= 0`) are importer representation; the canonicaliser already normalises the sampled
  empty-policy form.

## Follow-ups

1. Extend `storeCompare.canonicalValue` deep-normalisation if the re-run shows the same rows still
   differing after the empty-policy trim.
2. The 4 one-sided keys need a dump with both stores re-imported at the same block; they are either
   dust/asset-only entries the importer keeps as placeholders or a real apply-path miss.
