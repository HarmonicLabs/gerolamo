# Quantum Dingo devnet — wire capture notes (Phase D0, 2026-12-23)

Captured from `relay-1.quantum-dingo.uplc.dev:3001` (network magic 165) with the repo's
`@harmoniclabs/ouroboros-miniprotocols-ts` client (default handshake table).

- Handshake: **N2N version 14** accepted (`initiatorOnlyDiffusionMode: true`, `peerSharing: true`, `query: false`).
- ChainSync (`findIntersect([origin])`): relays **Dijkstra era index 7** (`[7, #6.24(header)]`) from block 0.
- BlockFetch `[8, [header, body]]` works for blocks 0–2.

Fixtures (committed): `src/pq/__vectors__/quantum-dingo/headers.json` (13 headers) and `blocks.json` (blocks 0–2).

## Real header shapes (block 0–160 scan)

| Field | Wire value |
|---|---|
| header body fields | **10** (Babbage layout *without* the Leios fields `block_body_contains_leios_cert` / `eb_references_announcement`) — not 12 |
| issuer (field 3) | **28 bytes** = pool key hash (`blake2b_224(cold object)`) — compact form |
| vrf_vkey (4) | 6148 B LaV public-key object |
| vrf_result (5) | `[128 B output, LaV proof object 13,978–13,996 B]` |
| opcert (8) | 4th element = **auth array** — block 0: `compact-intro` (`[[coldVkeyObj, sigObj]]`), blocks 1+: `compact-reuse` (`[]`) |
| KES signature | 1759 B (hashed-compact Sum6KES-FN-DSA-512 object: 4 B header + 1755 B body) |
| block 0 | blockNo 0, slot 983 (first block 983 s after systemStart) |
| scan of 160 headers | **2 intros** (block 0 = pool-1, block 63 = pool-2), **158 reuse**, 0 other forms |
| block sizes | block 0 23,741 B; blocks 1–2 22,178 / 22,187 B |

## Consequences for the codec/validator (D1/D2)

1. `decodePqHeader`/`encodePqHeaderBody` currently require the **12-field** body (Leios fields always written)
   → must accept a 10-field body on PQ networks (devnet never emits the Leios extension). Forging should emit 10 fields unless Leios is on.
2. Reuse is the normal case (158/160): validation must accept empty auth and find the introduction ancestor;
   only intro headers (first block of a pool, after opcert rotation) carry `[[coldVkeyObj, coldSigObj]]`.
3. `Authorize` path: issuer in header = 28-byte pool hash already — `shelleyFacts` must not re-hash it (D2).
4. KES signature is the hashed-compact (0xF102) object — 1759 B matches `object header 4 + 1755` (666-byte FN-DSA sig + 897-byte leaf vkey + 6×32-byte path).
