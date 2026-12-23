# Blink Labs post-quantum measurements — notes (2026-12-18)

Source: Blink Labs Medium "What does a post-quantum Cardano node cost? We built one to find out"
(https://medium.com/@blinklabs_io/what-does-a-post-quantum-cardano-node-cost-we-built-one-to-find-out-3049cdfb2052),
full data in blinklabs-io/dingo issue #7792. Experiment on `pq-prototype` branches: gOuroboros + Bursa + Dingo,
Dijkstra era from genesis, 1 s slots, 3 pools + relay, tx pump 5 tx/s, 11 scenarios x 3 machines (4c/8t/32 GB).

## Network now public

- **Quantum Dingo testnet**: https://quantum-dingo.uplc.dev/ — post-quantum devnet running Dingo `pq-prototype`;
  faucet, genesis files + peer topology published there, Bursa generates PQ keys/addresses.
- Second independent client speaking the same PQ wire format: Bean (https://github.com/zw3rk/bean) — good wire test.
- Wire format is Dijkstra untouched; PQ objects carried as CIP-0206 versioned byte strings. One genesis setting
  flips PQ mode on; then Ed25519 and ECVRF are rejected outright (no hybrid).

## Roles (confirmed against our PLAN section 2.3)

| Role | Scheme |
|---|---|
| Tx witnesses | ML-DSA-44 (FIPS 204) |
| Block header signatures / KES leaf | FN-DSA-512 (Falcon) in Sum6KES |
| Governance keys | SLH-DSA-SHA2-128s (FIPS 205) |
| VRF | LaV (lattice; no standardized PQ VRF; unaudited) |
| Leios votes | BLS (status quo) or FN-DSA-512 (fully PQ, no aggregation) |

## Sizes (mean / encoded, identical every run)

- PQ header **24,791 B** vs classical **889 B** (~28x). LaV VRF part = **20.3 KB (82%)**: key 6,148 B, proof
  13,974 B, output 128 B. FN-DSA KES signature 2,780 B; cold-key + opcert signature add 1,571 B.
- 1-input tx: 203 B -> **3,849 B** (~19x), 97% is the ML-DSA-44 witness + key.
- All byte limits (header, tx, block body, EB) must move with it.

## Primitives

- LaV proving **97 ms**, verifying **4.1 ms** (ECVRF: << 1 ms). Dingo proves leader schedule ahead of the epoch
  in parallel -> proving cost lands at epoch boundaries; verifying is paid by every node on every header.
- FN-DSA-512: sig 666 B, key 897 B, verify 43 µs, keygen ~9.3 ms (Go).
- ML-DSA-44: fast sign/verify, sig 2,420 B.
- SLH-DSA-SHA2-128s: sign ~1 s (fine for rare governance keys).

## KES (Sum6KES + FN-DSA-512 leaf, go-fn-dsa)

- Sig 2,780 B = 666 + 2x897 leaf keys + 5x64 hash; 32-byte verification key stays, opcert unchanged.
  Signing key 2,338 B serialized.
- **Hashed compact variant**: sig **1,755 B** (-1,025), signing key 608 B (same as Ed25519 today).
- Evolve 0->1: 5.8 ms; worst step 31->32: 225 ms; fresh keygen 446 ms; verify 46 µs.
- **Trap:** seed-only signing key re-derived leaf key every signature (7 ms); keeping the active leaf key
  expanded in memory (derived on activation, wiped on evolve) gives **0.43 ms** signing, no extra evolve cost.
  Our WASM FN-DSA KES must cache the expanded leaf key the same way.
- Comparison: IOG cardano-pq-explorations Falcon-512 Sum6KES (PQClean portable/AVX2): AVX2 signs 245 µs vs our
  433 µs(Go), Go faster at verify/evolve/keygen 9-26%.

## Running costs (Praos + Leios runs, same machine)

- PQ pool **3.2-4.7x CPU** of classical twin. Header validation **8.8 ms vs 1.4 ms** (6x), mostly LaV proof.
  Memory peak within ~18% of classical; storage 2-7x larger.
- Without VRF (Tachys leader election, no Leios): CPU 1.1-1.5x, header validation **0.57 ms**.

## Leios endorser blocks

- 260 KB EB: PQ holds ~67 simple txs (classical >1000); included 16.8% submitted (classical 88.8%), median wait
  1 min -> 11 min; ~1 tx/s capacity. 1 MB: 58% (41-87). **2.5 MB: 94.6% vs 96.9%** classical (within noise).
  DB at 2.5 MB ends 107 MB PQ vs 15 MB classical.

## Votes / certificates at mainnet scale

- BLS cert grows only by bitmap: 89 B (3 voters), 465 B (3,000). FN-DSA has no aggregation: 674 B/voter ->
  67 KB (100), 303 KB (450), **2.0 MB (3,000)**; verify 33 ms vs 5.1 ms BLS. Mainnet-scale fully PQ cert ~ as big
  as the 2.5 MB EB it certifies. 3-voter FN-DSA cert: 2,069 B vs 90 B BLS, verify 0.33 ms.

## Header shrink options (no VRF change)

- Compact KES: -1,025 B/header.
- **Operational certificate reuse**: cold key + cert signature only in the first header introducing a cert; later
  headers carry the 28-byte pool key hash and validate against the stored cert (fail closed). Saves ~1.6 KB/header
  after the first. IOG devnet arrived at the same design.
- Tachys without VRF: PQ header **4,488 B**; with compact KES + cert reuse averaged **1,923 B** (3,493 on a
  cert-introducing header); 99.1% tx inclusion, 0.27 ms validation, ~10% CPU over classical.
  Note Tachys (block every slot) and Leios do not combine without changes (EB certified only if next block >= 14 slots).

## Untested / caveats

- Shared single-machine networks: propagation = processing cost, not the wire (no real latency/bandwidth).
- Only 3 pools + relay; LaV security not established (only benchmarked); no PQ aggregate yet.
- Pure Go timings (no asm/C).

## What it means for Gerolamo PQ plan

- Phase 1 impl choices match (FN-DSA go-fn-dsa WASM, ML-DSA/SLH noble, LaV vendored, Sum6KES). Keep the expanded
  leaf-key cache (0.43 ms vs 7 ms) in the Sum6KES signing path.
- Phase 2/3 (object codec + genesis `pqCrypto` gate): sizes/limits above set genesis thresholds (header ~24.8 KB,
  tx ~4 KB base growth, EB >= 2.5 MB for Leios), match Dingo `pq-prototype` genesis fields.
- Phase 7 (devnet): the public Quantum Dingo testnet publishes genesis + topology — target for a multi-pool run
  and cross-client (Bean) wire test; our 1 s slot / 200-slot epoch devnet params should mirror it.
- Phase 8 (measurement): expect header validation ~8.8 ms (LaV 4.1 ms of it), PQ pool CPU 3.2-4.7x classical,
  storage 2-7x; plan Tachys-style no-VRF only if Leios not combined.

## Update 2026-12-23 — dingo issue #7792 (full data, newer runs)

Source: https://github.com/blinklabs-io/dingo/issues/7792 ("Post-quantum Dingo-only devnet prototype"), body + 3 comments (through 2026-12-21).
Harness `internal/test/devnet/pqnet`: 3 pools + relay, Dijkstra from epoch 0, 1 s slots, 30 min, KES rotation at period 40 of 20-slot periods.
Latest variant rows are the closest to the public devnet genesis (`kes: hashed-compact-sum6-fn-dsa-512`, `opcertReuse: true`):

| | Praos PQ (Go) | Leios 2.5 MB PQ | compact KES + reuse (Leios 2.5 MB) | Tachys no-VRF, compact KES + reuse |
|---|---|---|---|---|
| Header size, mean | 24,757 B | 24,792 B | 22,332 B | 1,923 B |
| Header validation, mean | 8.81 ms | 8.77 ms | 8.71 ms | 0.27 ms |
| Forge, mean | 58.9 ms | 163 ms | 65.4 ms (sign 65.4) | 4.7 ms |
| Block apply, mean | 8.3 ms | 46.8 ms | – | – |
| Propagation adoption p50 (3 hosts) | 32.4 ms | 31.7 ms | – | – |

Primitive bench (mean of 3 machines; PQ sign includes deriving the key from its 32-B seed):
Ed25519 26 µs sign / 63 µs verify; ML-DSA-44 1,312 B pk / 2,420 B sig, keygen 229 µs, sign 669 µs, verify 133 µs;
FN-DSA-512 897 B / 666 B, keygen 9.3 ms, sign 9.7 ms, **verify 43 µs**; SLH-DSA-SHA2-128s sign 964 ms;
LaV VRF 6,148 B pk / 13,974 B proof, **prove 97 ms, verify 4.1 ms**.
Sum6KES-FN-DSA-512: sig 2,780 B (compact 1,755 B); sign 0.43 ms and verify 46 µs **only when the active leaf key is kept expanded**;
evolve 5.8 ms from period 0 / 225 ms from period 31; keygen 446 ms. Seed-only stateless signing pays the FN-DSA keygen per signature (~10 ms).

Notes for Gerolamo:
- Compact KES + certificate reuse (`opcertReuse`) is what the public devnet runs; both cut header size ~2.5 KB. Header validation stays ~8.7-9 ms (LaV verify dominates).
- Forge in the 1 s slot: LaV prove 97 ms + build (~65 ms under load) + sign + self-validate fits (~200 ms), **if** the prove happens per slot (lazy). Precomputing an 86,400-slot epoch serially = 2.3 h.
- Their "forge: sign" 61-77 ms under Leios is flagged open (one KES signature is 0.43 ms) — treat compact-KES forge sign cost as expected O(1 ms) + LaV prove.
- Their harness epochs are 200/300 slots; the public devnet is 86,400 slots (1 day) with f = 0.05, KES period 129,600 slots (36 h).
- Rotations: all pools reloaded rotated credentials, put the certificate on chain and forged after rotation (highest period forged 88).
