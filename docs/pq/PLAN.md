# Quantum-resistant Gerolamo implementation plan

**Branch:** `feat/quantum-resistant` (worktree `/media/bakon/data/Dev/HarmonicLabs/gerolamo-pq`, based on `origin/master` `ce21df4`).
**Goal:** a Gerolamo devnet node that speaks the same post-quantum wire format as Blink Labs' Dingo post-quantum prototype (post-quantum Dijkstra devnet), gated by the Shelley-genesis `pqCrypto` setting so classical networks behave exactly as today.
**Conformance target:** blinklabs-io/dInGo issue #7792 "Post-quantum Dingo-only devnet prototype" + the three `pq-prototype` branches.
**Tech stack:** TypeScript on Bun; `@harmoniclabs/kes`, `@harmoniclabs/crypto`, `@harmoniclabs/cardano-ledger-ts` (vendored tarballs in Gerolamo), new `src/pq/`.

> Not a production spec: the Dingo prototype is experimental and pinned between three `pq-prototype` branches; nothing is expected to land on their `main`. Re-pin the branch heads before each phase.

---

## 1. Sources of truth (pinned)

| Source | What it fixes |
| --- | --- |
| https://github.com/blinklabs-io/dingo/issues/7792 | approach, role→scheme table, devnet genesis, measured results, acceptance criteria |
| `blinklabs-io/gouroboros` branch `pq-prototype` @ `ab1345fc` | `pqcrypto/` (object codec, config, KES, VRF, sign), `kes/` Sum6, `consensus/pq.go`, `ledger/common/pq.go`, `ledger/verify_kes.go`, `internal/lav/` |
| `blinklabs-io/dingo` branch `pq-prototype` @ `a44c5f9a` | `config/cardano/pq.go` (genesis `pqCrypto` parser), `internal/test/devnet/pqnet/` (devnet generator + harness) |
| `blinklabs-io/bursa` branch `pq-prototype` @ `84217129` | key generation / key files / addresses per role |
| CIP-0206 (`CIP-0206/README.md`) | versioned object encoding, CIP algIds `0x0001–0x0004`, test vectors `test-vectors.json` |
| CPS-0027, CPS-0030, CIP-1371 | why (PQ signature builtins, quantum-secure settlement, overall migration) |

## 2. Conformance contract (must match Dingo byte-for-byte)

### 2.1 Versioned object (CIP-0206 extension)
```
object = version(0x01) || algId(uint16 BE) || kind(uint8) || body
kind: 0x01 public key, 0x02 signature, 0x03 VRF proof (local VRF only)
header = 4 bytes
```
Verifier dispatches on `algId`, never on field length. Reject (malformed → error, not false) wrong version, unknown algId, wrong kind for the alg, wrong body length. A well-formed object whose signature does not verify returns false.

| algId | scheme | kind / sizes (bytes) | where in Gerolamo |
| --- | --- | --- | --- |
| `0x0001` | ML-DSA-44 (FIPS 204) | pk 1312, sig 2420 | transaction witnesses: payment, stake, DRep, committee hot |
| `0x0002` | ML-DSA-65 | pk 1952, sig 3309 | accepted by witness verifier (policy lets any pqcrypto sig scheme through) |
| `0x0003` | ML-DSA-87 | pk 2592, sig 4627 | same |
| `0x0004` | SLH-DSA-SHA2-128s (FIPS 205) | pk 32, sig 7856 | committee cold keys, genesis delegate keys |
| `0xF001` | FN-DSA-512 (go-fn-dsa, draft FIPS 206) | pk 897, sig 666 | pool cold key, opcert signature |
| `0xF101` | Sum6KES-FN-DSA-512 | pk 32 (raw root), sig 2780 | block-header KES signature (genesis `kes` empty / `sum6-fn-dsa-512`) |
| `0xF102` | HashedCompactSum6KES-FN-DSA-512 | pk 32, sig 1755 | block-header KES signature (genesis `kes: hashed-compact-sum6-fn-dsa-512`) |
| `0xF202` | LaV-128-FS VRF | pk 6144, proof 1..24576 (~14 KB) | block-header VRF proof (kind 0x03); output 128 bytes |
| `0xF301` | FN-DSA-512-VoteList | sig 1..2 MiB | Leios votes only (deferred) |

LaV constants (gouroboros `internal/lav/internal/core/lav.go`): `SeedSize = 32` (genesis `vrfParamsSeed` is 32 bytes hex), `OutputSize = 128`, `VerifyingKeySize = 6144`. Proofs vary in length; canonical encoding enforced by `ParseProof`.

### 2.2 Genesis gate (Shelley genesis object `pqCrypto`)
```json
"pqCrypto": {
  "enabled": true,
  "vrfParamsSeed": "<64 hex chars = 32 bytes>",
  "kes": "sum6-fn-dsa-512" | "hashed-compact-sum6-fn-dsa-512",   // optional, default sum6
  "leiosVotes": "fn-dsa-512",                                      // optional, empty keeps BLS
  "opcertReuse": true                                              // optional
}
```
The Shelley genesis hash covers this object, so every node on the network agrees on gate + LaV setup seed. No `pqCrypto` / `enabled:false` → classical behaviour, unchanged (but post-quantum witness objects must be rejected when gate off). Gate on → reject Ed25519, Byron bootstrap witnesses, Ed25519 KES, ECVRF. Credential hashes cover the scheme identifier.

### 2.3 Roles (Dingo devnet)
| Role | Scheme |
| --- | --- |
| tx witnesses (payment, stake, DRep, committee hot) | ML-DSA-44 |
| KES leaf (Sum6) | FN-DSA-512 |
| pool cold key / opcert | FN-DSA-512 |
| committee cold, genesis delegate | SLH-DSA-SHA2-128s |
| VRF | LaV-128-FS (`lav-go`; unaudited, needs review before any production use) |

### 2.4 PQ devnet parameters (Dingo `pqnet/genesis.go`)
protocol version `12.0` (Dijkstra from epoch 0), `maxBlockHeaderSize` 32768, `maxTxSize` 65536, `maxBlockBodySize` 262144, `maxKESEvolutions` 62, `slotsPerKESPeriod` from config. Classical network keeps template limits. `TestDijkstraHardForkAtEpoch = 0` in node config.

### 2.5 OpCert reuse header form (`opcertReuse: true`)
Issuer is a pool key hash; the certificate's cold key and signature only travel in the header that first introduces the certificate on a chain.

## 3. Current Gerolamo surface (files the work will touch)

- `src/consensus/blockHeaderParser.ts`, `src/consensus/BlockHeaderValidator.ts`, `src/consensus/applyProfile.ts` — header parse/validate
- `src/consensus/vrfInputs.ts`, `src/consensus/fastVrf.ts` — VRF input/verify (ECVRF today)
- `src/consensus/rules/witnesses.ts`, `src/consensus/workers/witnessJob.ts` — tx witness validation
- `src/pool/forge.ts`, `src/pool/keystore.ts`, `src/pool/operator.ts`, `src/pool/kesSource.ts`, `src/pool/kesAgent/` — pool keys, opcert, block forging
- `src/consensus/genesis/*` — genesis parsing (add `pqCrypto`)
- `src/config/settings.ts`, `src/config/devnet/*` — network settings and devnet genesis
- `cddl/dijkstra/dijkstra.cddl` — where the byte layout is described today (unchanged CDDL; PQ object lives inside existing byte strings)
- New: `src/pq/` — `object.ts`, `config.ts`, `genesis.ts`, primitives

Deps today: `@harmoniclabs/kes` (Ed25519 Sum6), `@harmoniclabs/crypto`, `@harmoniclabs/cardano-ledger-ts`; no post-quantum primitive package yet.

## 4. Phased tasks

### Phase 0 — Spec pin and conformance matrix (this doc)
No code. Re-check branch heads, copy the conformance contract into `docs/pq/CONFORMANCE.md` when Phase 1 starts.

### Phase 1 — PQ primitives (spike → vendored implementations)
**Objective:** have ML-DSA-44, SLH-DSA-SHA2-128s, FN-DSA-512, LaV-128-FS VRF, Sum6KES-FN-DSA-512 (+ hashed compact) that pass known-answer tests.
**Files:** `src/pq/primitives/` (one dir per scheme) plus fixture vectors under `src/pq/__vectors__/`.
- ML-DSA-44 / SLH-DSA-SHA2-128s: evaluate Bun/Node native `crypto` ML-DSA/SLH-DSA support; else `@noble/post-quantum` (verify FIPS 204/205 parameter sets and deterministic signing). Pure functions: `verify(pk, msg, sig)`, `sign(seed, msg)`.
- FN-DSA-512: no JS impl in repo. Options: WASM build of `go-fn-dsa` (Go available?) or port. Spike first.
- LaV-128-FS: port of `gouroboros/internal/lav` (C/RustCrypto-derived lattice VRF; ~15 files) — likely WASM-compile `lav-go` (Go) or port; unaudited. Output/verify per `pqcrypto/vrf.go`.
- Sum6KES over FN-DSA leaf: extend `@harmoniclabs/kes` Sum6 to a generic leaf (deterministic seeded key generation, 6-level tree, root 32 B); hashed-compact variant (leaf sig 666 + leaf pk 897 + six 32-byte hashes → 1755).
**Tests:** CIP-0206 vectors `pqcrypto/testdata/cip0206-test-vectors.json` (encoding, verification, rejection groups for ML-DSA/SLH), `internal/test/conformance/kes_vectors.json`, `internal/lav/testdata/lav-kats.rsp`. Command: `bun test src/pq/primitives`.
**Commit:** `feat(pq): post-quantum primitives + KATs`.
**Gate:** KAT pass; no Gerolamo behaviour change yet.

### Phase 2 — `src/pq/object.ts`: versioned object codec
**Objective:** encode/decode/strict-validate CIP-0206 objects exactly like `gouroboros/pqcrypto/object.go`.
Files: `src/pq/object.ts`, `src/pq/object.test.ts`, `src/pq/alg.ts` (alg table incl. local `0xF0xx`/`0xF2xx` ids).
Functions: `encodeObject(alg, kind, body)`, `decodeObject`, `decodeAs`, `isObject`, `isSignatureObject`, `isSignaturePublicKeyObject`, `isKESSignatureObject`; body-length bounds per table.
**Tests:** all CIP-0206 rejection cases (bad version, unassigned alg, reserved 0x0000, wrong kind, short/long body, undersized/empty object) + round-trips + local IDs.
**Commit:** `feat(pq): CIP-0206 versioned object codec`.

### Phase 3 — Genesis gate + `PQConfig`
**Objective:** parse Shelley genesis `pqCrypto`; expose a per-network `PQConfig` (enabled, VRFSeed 32 B, KES alg default `0xF101`, `OpCertReuse`).
Files: `src/pq/config.ts`, `src/consensus/genesis/` parser, `src/config/devnet/` (add PQ variants later in Phase 7).
Rules: nil / disabled → classical; enabled + bad seed length / unknown `kes` → error; unknown `leiosVotes` → error; hash covers the object (no extra hash logic beyond genesis decoding).
**Tests:** parse gate JSON variants (defaults, invalid seed, unknown kes, disabled), classical genesis unchanged; gate-off witness reject path.
**Commit:** `feat(pq): genesis pqCrypto gate`.

### Phase 4 — Pool keys, opcert, KES (`FN-DSA-512` + `Sum6KES`)
**Objective:** key generation/keys for pool ops (cold + KES) with `pqCrypto` objects; opcert signing/verification; `OpCertReuse` header form.
Files: `src/pool/keystore.ts`, `src/pool/operator.ts`, `src/pool/forge.ts` (header fields), `src/pool/kesSource.ts`, `src/pool/kesAgent`.
- Pool cold key FN-DSA-512 object (0xF001), opcert signature object, opcert hot vkey stays raw 32 B KES root; KES period fields unchanged.
- KES scheme chosen by network config (0xF101 default; 0xF102 hashed compact).
- Reject Ed25519 KES / opcert when gate on; accept only configured KES alg.
**Tests:** gouroboros `pqcrypto` KES tests, `ledger/pq_opcert_reuse_test.go` vectors reused; forge round-trip (opcert → KES sign → verify).
**Commit:** `feat(pq): post-quantum pool keys and opcert`.

### Phase 5 — Headers: parse, validate, forge, size limits
**Objective:** parse PQ Dijkstra/Shelley header fields (KES sig object, VRF proof object + 128 B output, cold key/opcert), validate, and forge a PQ block header.
Files: `src/consensus/blockHeaderParser.ts` (detect gate; decode objects; `opcertReuse` issuer form), `src/consensus/BlockHeaderValidator.ts` (dispatch on algId; LaV verify via genesis seed; KES verify with period + evolution; ECVRF/Ed25519 rejected when gate on), `src/consensus/vrfInputs.ts`/`fastVrf.ts` (LaV path), `src/pool/forge.ts` (PQ header body + proof).
Header size expectations: classical 853 B → PQ ~24.8 KB (proof ~14 KB + KES ~2.8 KB + opcert 1.5 KB); set `maxBlockHeaderSize` from genesis protocol params.
**Tests:** gouroboros `ledger/pq_block_test.go`, `verify_header_pq_test.go` golden headers (parse → validate → re-encode), KES evolution past period 32, opcert rotation; negative tests (classical KES on gate network, malformed proof, wrong VRF seed).
**Commit:** `feat(pq): post-quantum header parse/validate/forge`.

### Phase 6 — Witnesses, credential hashes, ledger validation
**Objective:** PQ vkey witnesses verify; credential hashes cover the scheme identifier; classical rejected when gate on.
Files: `src/consensus/rules/witnesses.ts`, `src/consensus/workers/witnessJob.ts`, `src/ledger/` credential/store paths, `src/consensus/dijkstra/` tx validation.
Rules: every vkey witness = pq signature object over tx hash; any pqcrypto signature scheme accepted (role→scheme is tooling policy; Dingo uses ML-DSA-44 for tx roles); Byron bootstrap witnesses rejected; raw Ed25519 / ECVRF rejected when gate on; gate off rejects PQ objects (`ErrNotEnabled`).
**Tests:** gouroboros `ledger/common/pq_test.go` witness vectors, `ledger/pq_block_test.go` tx cases; own tests for credential key hash with scheme byte.
**Commit:** `feat(pq): post-quantum witnesses and credentials`.

### Phase 7 — PQ devnet genesis + multi-pool run
**Objective:** a PQ devnet that a Gerolamo node can run: genesis files + params + pools.
**Public target (2026-12-18):** the Blink Labs **Quantum Dingo testnet** https://quantum-dingo.uplc.dev/ (Dingo `pq-prototype`; genesis files + peer topology published there, faucet, Bursa PQ keys). Mirror its genesis params exactly and join it for interop; Bean (zw3rk/bean) is a second independent client on the same PQ wire format - the best wire check. Cost/measurement numbers: `docs/pq/DINGO_PQ_COST_NOTES.md`.
Files: `src/config/devnet-pq/` (or generated templates) `shelley-genesis.json` (`pqCrypto`, protocolVersion 12.0 major, limits 32768 / 65536 / 262144, maxKESEvolutions 62), `dijkstra-genesis.json` (from existing), `config.json` (`TestDijkstraHardForkAtEpoch: 0`), pool keys (FN-DSA-512 cold/KES, SLH-DSA committee), initial funds/stake.
Run: 3 pools + relay on one host, Dijkstra from epoch 0, 1 s slots, 200-slot epochs; KES evolution past period 32 and opcert rotation included; header/block-fetch/forging timings measured against an Ed25519 baseline with the same parameters (Phase 8).
**Tests:** devnet runs several epochs, blocks forged and adopted; KES evolution past period 32; opcert rotation; restart from store.
**Commit:** `feat(pq): PQ devnet genesis and multi-pool run`.

### Phase 8 — Measurement + conformance report
**Objective:** numbers comparable to Dingo #7792 and a written conformance report.
Files: `scripts/pq-measure.ts` (or harness in `internal`-style script) + `docs/pq/REPORT.md`.
Metrics: header size, block size mean/p95, tx size, bytes via chainsync/blockfetch, forge mean (build/sign/self-validate), header validation, block apply, adoption p50/p95, CPU per pool/relay, RSS, forged-vs-adopted blocks, tx included/submitted. Same harness parameters as Dingo (3 pools + relay, 1 s slots, 200-slot epochs, 5 tx/s, 30 min) so ratios compare.
**Commit:** `docs(pq): conformance and performance report`.

### Phase 9 — Leios votes (defer)
Only if Leios is on Gerolamo. FN-DSA-512 vote list `0xF301`, genesis `leiosVotes: "fn-dsa-512"`, BLS votes/certs unchanged otherwise. Dingo results show 260 KB endorser blocks collapse PQ throughput (13% inclusion); 2.5 MB fixes it (97%). Not needed for first conformance.

## 5. Validation gates (every phase)
- `bun test <new test files>` green (full `bun test --timeout 60000 ./src` at phase ends).
- TypeScript typecheck if the repo has it (`bun run typecheck` if present; else `bunx tsc --noEmit` on `src/pq`).
- Classical regression: existing devnet genesis and classical tests unchanged, `pqCrypto` absent → same bytes/behaviour.
- Conformance: vectors from gouroboros branch `pq-prototype` at pinned commit; re-pin if upstream moves.

## 6. Risks / open questions
- **No JS post-quantum primitives in repo today.** ML-DSA/SLH-DSA have JS libs (`@noble/post-quantum`); FN-DSA-512 and LaV-128-FS will likely need WASM (Go `go-fn-dsa`, `lav-go`) or a hand port. LaV is unaudited (Dingo says "needs review before use").
- **LaV-128-FS** proving cost ~88–115 ms and key/proof sizes huge (14 KB proof); VC cost on the forging path is small but epoch boundary schedule work is heavy. Gerolamo VRF key schedule must generate ahead.
- **Sizes:** header 29x, tx 19x, block 22x; 97% of a PQ tx is ML-DSA-44 witness. Capacity/storage limits from genesis (32768/65536/262144).
- **Dijkstra required at epoch 0** for Dingo PQ devnet; Gerolamo's Dijkstra support is on master but check `applyProfile`/CDDL for the exact era in use.
- **OpCert reuse** header form changes issuer/opcert encoding — must match gouroboros exactly if enabled.
- **Genesis hash** covers `pqCrypto`; any genesis edit changes the hash and all pool keys/opcert chain.
- **Dingo prototype is experimental**, branches are pinned by refs; format may move before anything lands. Re-pin at each phase.
- No wallet/ecosystem work; CIP-1371/CPS-0030 say component CIPs and dates are still open.

## 7. Open items for the operator (before Phase 1 spike)
1. Confirm the branch name (`feat/quantum-resistant`) and that `origin/master` `ce21df4` is the base.
2. Confirm the scope is the **Dingo PQ prototype** (ML-DSA-44 / FN-DSA-512 / SLH-DSA / LaV / Sum6 KES over FN-DSA) and not full CIP-1371 (no scheme finalised there).
3. Ask Blink Labs for the exact `pq-prototype` pins if they move (issue #7792 says nothing lands on main).
