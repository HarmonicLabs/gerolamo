# Quantum-resistant Gerolamo — progress tracker

Branch: `feat/quantum-resistant` (worktree `/media/bakon/data/Dev/HarmonicLabs/gerolamo-pq`, base `origin/master` `ce21df4`)
Plan: `docs/pq/PLAN.md`

| Phase | Status | Notes |
| --- | --- | --- |
| 0 Spec pin + conformance matrix | done | Conformance contract in PLAN.md §2; Dingo #7792 open; pins dingo `a44c5f9a`, gouroboros `ab1345fc`, bursa `84217129` |
| 1 PQ primitives (+ KATs) | partial (spike) | verify/sign for all five schemes; KATs green; see Phase 1 notes below |
| 2 `src/pq/object.ts` CIP-0206 codec | done | alg table + codec; 8 encoding + 8 rejection vectors; see Phase 2 notes |
| 3 genesis `pqCrypto` gate | done | `src/pq/config.ts` + genesis load check at src/utils/paths.ts; see Phase 3 notes |
| 4 pool keys / opcert / KES | partial | `src/pq/opcert.ts` helpers + `src/pool/keystorePq.ts` Bursa PQ envelope loaders/writers (cold skey/vkey, vrf skey/vkey, kes vkey, opcert); KES skey Sum-tree codec + BlockProducer/operator wiring left |
| 5 header parse / validate / forge | done | codec `src/pq/header.ts` + crypto `src/pq/headerVerify.ts` + parser/validator wiring + `src/pool/forgePq.ts` (`forgePqBlock`); forge→parse→validate round-trip test |
| 6 witnesses / credentials | in progress | PQ witness verify (D2): `src/pq/witnessVerify.ts`, gate-on `collectShelleyWitnesses` + `runWitnessVerifyJob`; credentials/DRep etc pending |
| 7 PQ devnet genesis + multi-pool run | in progress (D0+D1+D2 done) | live Quantum Dingo devnet (magic 165): real headers/blocks captured in `src/pq/__vectors__/quantum-dingo/`, wire facts in `docs/pq/DEVNET_NOTES.md`, join plan in `docs/pq/DEVNET_JOIN_PLAN.md`; header codec + validation handle the compact opcert-reuse form + 10-field bodies (fixtures test `src/pq/quantumDingo.test.ts`); PQ block view (`src/consensus/pqBlock.ts`) + CIP-0206 witness verify (`src/pq/witnessVerify.ts`) wired into rules/witness jobs (fixtures test `src/pq/quantumDingoBlock.test.ts`) |
| 8 measurement + conformance report | todo | |
| 9 Leios votes (defer) | todo | only with Leios on Gerolamo |

## Phase 1 notes (spike)
Implemented in `src/pq/schemes/` behind `SignatureScheme` / `KESPrimitive` (`types.ts`):
- **ML-DSA-44/65/87, SLH-DSA-SHA2-128s**: `@noble/post-quantum@0.8.0` (MIT, added to `package.json`/`bun.lock`), deterministic signing (`extraEntropy:false`), sign works and verifies. Noble ML-DSA takes a 32-byte FIPS 204 seed; gouroboros takes an expanded private-key seed (`mldsa.PrivateKeySize`) — reconcile before seed-based tooling/opcert.
- **FN-DSA-512, Sum6KES-FN-DSA (plain + hashed compact), LaV-128-FS**: Go 1.27.4 wasm (`src/pq/go/` → `src/pq/impl/pqgo.wasm`). FN-DSA is `github.com/pornin/go-fn-dsa v0.3.0` (public domain / Unlicense); KES tree and Lav128FS are copied from gouroboros pq-prototype (`src/pq/go/internal/lav`, 0BSD/Apache/MIT license files retained); `wasm_exec.js` is Go BSD-3. Rebuild: `cd src/pq/go && GOOS=js GOARCH=wasm go build -ldflags='-s -w' -o ../impl/pqgo.wasm .`. FN-DSA key generation is seed-deterministic and signing works but is randomized (FIPS 206 draft), so KATs assert golden signatures verify and KES deterministic fields (leaf key + sibling hashes after the 666-byte leaf signature) match byte-for-byte. Sum6KES is stateless `sign(seed, period, msg)` over BLAKE2b-256 (`@harmoniclabs/crypto`, existing dep) + FN-DSA leaf; secret-key evolution/serialization is not implemented yet (Phase 4).
- **LaV-128-FS**: proving works with fixed/random 32-byte coins; public keys and outputs match the C reference KATs; first Lav128FS proof encoding pinned. Experimental/unaudited per PLAN.
- **Tests**: `bun test ./src/pq --timeout 30000` → 13 pass / 201 expect calls / 5 files; `bun x tsc --noEmit -p tsconfig.json` clean. Tested CIP-0206 verification booleans (10 ML-DSA + 3 SLH-DSA), all three LaV C KATs, classical Sum6KES Ed25519 vectors (gouroboros conformance), and generated FN-DSA / PQ-KES / LaV vectors. Not yet wired: CIP-0206 encoding (8), rejection (8), and 3 failure vectors need Phase 2 object codec.

Vector sources (gouroboros `pq-prototype` re-pinned at `36ecdedd46cb410e746979102d5c5b633120c0a3`; PLAN pin `ab1345fc` has moved):
- `pqcrypto/testdata/cip0206-test-vectors.json` (CIP repo commit `9b02c3e5`) sha256 `3239cfef5469e1c8420dcaf8a2e383ae54215c02b776ed4ce4a3093999ce629d`
- `internal/lav/testdata/lav-kats.rsp` sha256 `2e592aca65891e0ead5f18b2c2b43e1f935bee2efff0f03a918fc53593791085`
- `internal/test/conformance/kes_vectors.json` sha256 `b72d6afdb74a1838ce5980d6ec31d79084bad414d5f1c8f590cffb0eac3289da`
- `src/pq/__vectors__/pq-kats.json` (generated from gouroboros `kes` / `internal/lav` + go-fn-dsa v0.3.0) sha256 `6e0c12feab98335ff18525f27d6aede3fa0bf92343b68b2745778b5d67c3330a`

## Phase 2 notes
Implemented `src/pq/alg.ts` (alg/kind table incl. local `0xF001`/`0xF101`/`0xF102`/`0xF202`/`0xF301` ids with inclusive body bounds) and `src/pq/object.ts`:
- `encodeObject(algId, kind, body)`, `decodeObject(bytes)`, `decodeAs(bytes, algId, kind?)` for `version(0x01) || algId(u16 BE) || kind(u8) || body`; strict rejection on bad version, unassigned/reserved alg, disallowed kind, short/long body, undersized/empty object.
- Predicates `isObject`, `isSignatureObject`, `isSignaturePublicKeyObject`, `isKESSignatureObject`.
- **Tests**: `bun test ./src/pq --timeout 30000` -> 19 pass / 371 expect calls / 6 files; `bun x tsc --noEmit -p tsconfig.json` clean. All 8 encoding vectors decode and re-encode byte-identically; all 8 rejection vectors throw; local ids round-trip incl. LaV proof range 1..24576 and VoteList sig range 1..2 MiB.

## Phase 3 notes
Implemented `src/pq/config.ts` (`PQConfig`, `CLASSICAL_PQ_CONFIG`, `pqConfigFromGenesis`) and the `pqCrypto` field on `ShelleyGenesisConfig` (`src/types/ShelleyGenesisTypes.ts`):
- absent / `enabled:false` -> classical (no effect on existing networks); enabled requires a 64-hex-char `vrfParamsSeed` (32 B -> `vrfSeed`), `kes` defaults to `sum6-fn-dsa-512` (`0xF101`) or `hashed-compact-sum6-fn-dsa-512` (`0xF102`), `leiosVotes` optional (`fn-dsa-512` -> `0xF001`, empty/null keeps BLS), `opcertReuse` bool default false. Unknown names and malformed types throw.
- The genesis loader (`getShelleyGenesisConfig` in `src/utils/paths.ts`) calls `pqConfigFromGenesis` so a malformed gate fails at load; classical genesis unchanged.
- **Tests**: `bun test ./src/pq --timeout 30000` -> 25 pass / 396 expect calls / 7 files; `bun x tsc --noEmit -p tsconfig.json` clean. Gate variants (absent, disabled, defaults, explicit KES/Leios/opcertReuse, bad seed, unknown names), plus preview genesis no-gate check and gated JSON round-trip.
- Gate-off PQ witness rejection lands with Phase 6 witness checks.

## Phase 4 notes (pure helpers done; pool wiring pending)
Implemented `src/pq/opcert.ts`:
- `pqGenerateColdKey(seed?)` -> FN-DSA-512 keypair as CIP-0206 public-key object (`0xF001`, kind pk, 897 B body; `vkeyObj` = 901 B), `pqColdVkeyBody`.
- `pqSignOpcert(kesVkey, counter, kesPeriod, cold)` signs the classical `opcertSigningBytes` message (shared with `src/pool/keystore.ts`) with FN-DSA-512; signature is a `0xF001` signature object (666 B body, 670 B encoded); KES root stays raw 32 B.
- `pqCheckOpcert(oc, input)` mirrors `checkOperationalCert`: object shape + cold sig + KES key match + period window + on-chain counter rules; malformed objects fail closed.
- `pqKesScheme(cfg)` selects `sum6KesFndsa512` (`0xF101`, default) or `hashedCompactSum6KesFndsa512` (`0xF102`) from `PQConfig.kesAlgId`; `pqKesSignObject` / `pqKesVerifyObject` wrap scheme signatures in `0xF101`/`0xF102` signature objects and reject cross-scheme, raw Ed25519 or malformed bytes.
- **Tests:** `bun test src/pq/opcert.test.ts --timeout 30000` -> 7 pass / 94 expect calls (16.7 s, FN-DSA wasm); `tsc --noEmit` clean. Covers object shapes, opcert round-trip at evolutions 0/32/61, period expiry, counter below/skips-ahead, tamper/wrong-key, sum6 + hashed compact KES at periods 0/5/33/63, period 64 throws, cross-scheme rejection.
- Keystore glue: `src/pool/keystorePq.ts` (Bursa `pq-prototype` TextEnvelope formats, `PQEnvelopeType`): `loadPqColdSigningKey` (32-B seed -> `PqColdKey`), `loadPqColdVerificationKey` (901-B FN-DSA object, `decodeAs`-validated), `loadPqVrfSigningKey(skey, vkey?, vrfParamsSeed)` (32-B LaV seed -> vkey object + `vrf.vkey` mismatch check), `loadPqKesVerificationKey` (32-B root), `decodePqOperationalCert` / `encodePqOperationalCert` / `readPqOperationalCert` (`[[kes_vkey, counter, kes_period, coldSigObject], coldVkeyObject]`, objects validated). Kept out of the validation-worker import graph (loads the Go wasm).
- **Tests:** `src/pool/keystorePq.test.ts` -> 4 pass / 15 expect calls (cold skey/vkey + classical-type rejection, VRF derive + vkey mismatch, KES root, opcert round-trip passing `pqCheckOpcert`); `tsc --noEmit` clean.
- Remaining Phase 4 glue: Bursa KES signing key (`KesSigningKeyPQ_sum6kes_fndsa512_EXPERIMENTAL`, `[period, data]` with `SumSecretKey.Data` tree, not the 32-B seed) needs the Sum6 secret-key tree codec; `BlockProducer`/`operator.ts` do not call the PQ loaders yet.

## Phase 5 notes (codec done; wiring pending)
Implemented `src/pq/header.ts`:
- `decodePqHeader(raw, cfg?)` / `decodePqHeaderBody(cborBody)` — strict 12-field PQ Dijkstra body: issuer = signature public-key object, vrf_vkey = LaV public-key object (0xF202), vrf_result = [128-byte output, LaV proof object], opcert = [32-byte hot vkey, counter, kes_period, signature object], KES signature = 0xF101/0xF102 signature object matching the gate's `kesAlgId`; prev_hash null / 32 B, eb_announcement null / [hash32, u32], leios bool. Classical 10-field and malformed values throw.
- `encodePqHeaderBody(b)` / `encodePqHeader(h, cfg?)` — same field validation; decode -> encode round-trips byte-identical.
- `src/pq/headerVerify.ts`: `pqVerifyVrf` (LaV certificate under the genesis `vrfSeed` over the VRF input), `pqVerifyOpcertSig` (FN-DSA-512 over `opcertSigningBytes`), `pqVerifyKes` (KES object at `slot / slotsPerKESPeriod - opcert.kesPeriod`, opcert period window enforced), `verifyPqHeaderCrypto` (the three checks), `pqLeaderValue` (`blake2b_256("L" || 128-byte output)`).
- **Tests:** `bun test ./src/pq --timeout 30000` -> 43 pass / 525 expect calls / 10 files; `tsc --noEmit` clean. Codec round-trip, hashed compact KES gate, null prev hash + EB announcement, classical 10-field rejection, malformed field negatives, wrong KES scheme fails closed; generated PQ header verifies all three crypto checks, wrong VRF input/output, other cold key/tampered opcert sig, KES before period / expired / evolution 1, leader value.
- Wiring done (parser + validator):
  - `src/pq/config.ts`: process-wide gate state `setPqGate(cfg)` / `pqGate()` (classical until a network's genesis sets it); `getShelleyGenesisConfig` (`src/utils/paths.ts`) sets it after validating `pqCrypto`.
  - `src/consensus/blockHeaderParser.ts`: `PqParsedHeader` (`__pq: true`, `body` = `PqHeaderBody` with the ledger-ts field names, `kesSignature`, exact wire `bodyBytes` from the lazy array); Dijkstra era 8 decodes with `decodePqHeader` when the gate is enabled, ledger-ts otherwise.
  - `src/consensus/BlockHeaderValidator.ts`: gate on -> era 8 + `isPqParsedHeader`, `verifyPqHeaderCrypto` over `praosVrfInput(slot, nonce)` with `genesis.slotsPerKESPeriod` / `maxKESEvolutions`; `options.skipVrf` honoured (opcert + KES only). `headerVerify` is imported **lazily**: its Go wasm top-level await hung every validation worker when statically imported. `getCachedShelleyGenesis` is now keyed by genesis path (a single slot leaked the first genesis across configs).
  - `src/consensus/workers/validationJob.ts`: loads the genesis (cached) before `headerParser` so a fresh worker has the gate set.
- Forge: `src/pool/forgePq.ts` `forgePqBlock(PqForgeInput)` — PQ Dijkstra block: LaV proof over `praosVrfInput(slot, nonce)` (key seed + optional coins), FN-DSA opcert object, KES object at `kesPeriodOfSlot - opcert.kesPeriod`, block_body from `dijkstraBlockBodyFromSegments`; returns the classical `ForgedBlock` shape (`headerBytes`, `headerHash`, `blockFetchBytes` `[8, [header, block_body]]`, `rollForwardData`).
- **Tests:** `src/consensus/blockHeaderParser.pq.test.ts` (3 tests: forged PQ block's roll-forward parses via `localRollForwardMessage`, validateHeader true / wrong nonce false / skipVrf true through a temp `pqCrypto` genesis, non-PQ body rejected); `bun test ./src/consensus --timeout 30000` -> 936 pass / 0 fail (103 files); `bun test ./src/pq --timeout 30000` -> 43 pass / 0 fail; `tsc --noEmit` clean.
- Wiring still to do (Phase 4 keystore/operator): Bursa PQ TextEnvelope types — `StakePoolSigningKeyPQ_fndsa512_EXPERIMENTAL` (32-B seed), `StakePoolVerificationKeyPQ_fndsa512_EXPERIMENTAL` (901-B object), `VrfSigningKeyPQ_lav128_EXPERIMENTAL` (seed) / `VrfVerificationKeyPQ_lav128_EXPERIMENTAL` (6148-B object), `KesSigningKeyPQ_sum6kes_fndsa512_EXPERIMENTAL` (`[period, data]`, data = Sum6 SumSecretKey tree, 608-like layout — NOT the 32-B seed our stateless scheme uses, so reading a Bursa KES skey needs the Sum tree serialization ported), `KesVerificationKeyPQ_sum6kes_fndsa512_EXPERIMENTAL` (32-B root). Opcert PQ envelope: `[[kesVkey, issueNumber, kesPeriod, coldSig], coldVkey]`.


## D2 notes — PQ block view + witnesses (Quantum Dingo)
- `src/consensus/pqBlock.ts` `decodePqBlockView(blockData, cfg)` builds the rule-facing view (`{era: 8, block: {header, transactions, transactionBodies, transactionWitnessSets, auxiliaryDataSet, invalidTransactions, leiosCertificate, perasCertificate, blockBodyBytes, computeBlockBodyHash}}`): its own PQ header view (`__pq`, `body`, `kesSignature`, `bodyBytes`, `rawHeaderBytes`, `toCbor*`), tx bodies via ledger-ts `DijkstraTxBody`, witness map key 0 kept as raw `{vkey, signature}` bytes (ledger-ts `VKeyWitness` = 32 B Hash32 / 64 B Signature cannot decode CIP-0206 objects), non-vkey witness fields via ledger-ts `DijkstraTxWitnessSet.fromCborObj(map without key 0)` copied onto a plain object (fields are getter-only), `cborRef.toBuffer` kept for phase-2. `block.header` = PQ body (slot/prevHash/protocolVersion/leiosCertified read by rules & accessors).
- Wired: `blockParser` (gate on -> view), `runBlockRulesJob` (`setPqGate(pqConfigFromGenesis(job.genesis))`, decode via view; `collectShelleyWitnesses` gets gate from module state in the worker), `runBlockWitnessJob` (`job.pq = {kesAlgId}` -> view + `collectShelleyWitnesses(..., true)`), `ValidationPool.verifyBlockWitnesses` passes `pq` from main-thread `pqGate()`.
- Witnesses: `src/pq/witnessVerify.ts` `verifyPqWitnessObject` (CIP-0206 pk+sig objects, same alg, pure-TS noble schemes ML-DSA-44/65/87 + SLH-DSA; FN-DSA-512 witnesses refused until Phase P). `runWitnessVerifyJob` detects object keys (`isSignaturePublicKeyObject`) -> PQ verify, else ed25519. `collectShelleyWitnesses(bodyHash, wits, pqEnabled)`: gate on -> objects only (problems for ed25519 / bootstrap), key hash `blake2b_224(vkey object)`.
- `shelleyFacts` issuer hash: 28-B compact issuer used as-is (pool key hash), classical blake2b_224. VRF key hash stays `blake2b_256(vrf key object)`.
- Tests `src/pq/quantumDingoBlock.test.ts` (3): real empty blocks view/body-hash equals header `block_body_hash`; synthetic block with ML-DSA-44 witness (tagged/untagged set) decodes, collects (`proves = blake2b_224(key object)`), verifies in `runWitnessVerifyJob` and `runBlockWitnessJob({...pq:{kesAlgId:0xF102}})` -> `[true]`, tampered sig/msg false; gate-on ed25519 rejected + gate-off ed25519 still verifies, bootstrap rejected.
- Suites: `bun test ./src/pq` 50 pass; `./src/consensus ./src/pool` 996 pass / 1 skip; tsc clean; harbor gate PASS `7311a0ef9c8ae15a`.
- Not done in D2: opcert-reuse ancestor-lookup provider for live sync validation (hook exists), FN-DSA-512 witness scheme (Phase P), Dijkstra leios certificate decode on PQ (devnet off -> raw bytes placeholder).

## Next action
**D3** (next): `src/config/quantum-dingo/` bundle (config.json + genesis files + topology-public) + network choice, custom epoch geometry into workers, sync from genesis to tip validated against relay tip; then D4 pool keys/registration; then `BlockProducer` wiring / Phase P pure-TS.

## Backlog (not on the Quantum Dingo D-path; asked by Mike in Discord — do not start without go)
- [ ] Document Gerolamo's node modes in the Gerolamo MCP docs so users can ask about them: relay-only / info-only node, normal full node, the 3 Blockfrost modes (for Blockfrost users through full Blockfrost mode), and archive node mode that can adopt full cardano-db-sync schemas.
