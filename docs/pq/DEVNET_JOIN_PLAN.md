# Quantum Dingo devnet — Gerolamo join + block-producer plan

**Goal:** Gerolamo syncs the public Blink Labs **Quantum Dingo** PQ devnet (`quantum-dingo.uplc.dev`, network magic **165**) from genesis and produces blocks on it as a registered pool.

**Constraint: no WASM.** The PQ primitives are currently a Phase-1 spike in Go wasm (`src/pq/impl/pqgo.wasm`). The shipping path (validation, forging, producer) must be **pure TypeScript** — the wasm may stay only as a test-vector oracle outside `src` runtime imports (same rule as Gerolamo's Mithril: "WASM debug/compare only").

**Architecture:** the devnet is plain Dijkstra (protocol 12.0, era 8) with one genesis switch on (`pqCrypto`) *plus* `opcertReuse: true`, so the wire carries the **compact operational-certificate header form** on every block. Gerolamo already parses/validates/forges the non-compact PQ header; the work below closes the gap between "PQ header" and "a real devnet block" (compact opcert, PQ witnesses, PQ block body view) and wires the existing classical `BlockProducer` to the PQ forge/keys.

**Tech stack:** Bun + TypeScript, `src/pq/*` (primitives currently Go wasm → pure-TS port in Phase P), `src/pool/forgePq.ts`, `src/pool/keystorePq.ts`.

---

## 0. Devnet facts (checked 2026-12-23 from `https://quantum-dingo.uplc.dev/config/quantum-dingo-config.tar.gz`)

| Item | Value |
|---|---|
| networkMagic / systemStart | **165** / `2026-12-18T08:56:32Z` |
| slotLength / epochLength / activeSlotsCoeff / securityParam | **1 s** / **86400 slots (1 day)** / **0.05** / 432 |
| slotsPerKESPeriod / maxKESEvolutions | 129600 (36 h) / 62 |
| protocolVersion | **12.0**, `TestDijkstraHardForkAtEpoch: 0`, `ExperimentalHardForksEnabled: true` |
| limits | maxBlockHeaderSize **49152**, maxTxSize **65536**, maxBlockBodySize **262144** |
| genesis `pqCrypto` | `enabled: true`, `kes: "hashed-compact-sum6-fn-dsa-512"` (**0xF102**), **`opcertReuse: true`**, `vrfParamsSeed: d7fef62e…96ed` |
| poolDeposit / minPoolCost / keyDeposit | 500 000 000 / 340 000 000 / 2 000 000 lovelace |
| peers | `relay-1.quantum-dingo.uplc.dev:3001`, `relay-2.quantum-dingo.uplc.dev:3001` (topology-public.json) |
| genesis pools | DINGO (pool-1) and BEAN (pool-2); community pools register + get delegated |
| faucet | 10 000 tADA / 24 h per GitHub account (address); **1 000 000 tADA** delegation slot per GitHub account, effective epoch+2 (28/32 slots free) — GitHub OAuth, **operator action** |

Files: `byron-genesis.json`, `shelley-genesis.json`, `alonzo-genesis.json`, `conway-genesis.json`, `dijkstra-genesis.json`, `config.json`, `genesis-hashes.json`, `topology-public.json`.

## 1. What already exists (Phases 1–5)

- `src/pq/header.ts` — PQ Dijkstra header codec (non-compact form: issuer = 901-B FN-DSA object, opcert = `[kes, counter, period, sigObject]`), gate `kesAlgId` **already covers 0xF102**.
- `src/pq/headerVerify.ts` — LaV VRF, FN-DSA opcert, KES object at evolution.
- `src/consensus/blockHeaderParser.ts` `PqParsedHeader` + `BlockHeaderValidator` PQ branch (gate from genesis; `isPqParsedHeader`).
- `src/pool/forgePq.ts` `forgePqBlock` (LaV proof, FN-DSA opcert, KES object, classical `ForgedBlock` shape).
- `src/pool/keystorePq.ts` Bursa PQ TextEnvelope loaders (cold/VRF/KES vkey, opcert).
- `src/pq/config.ts` `pqConfigFromGenesis` already parses `opcertReuse` (`PQConfig.opcertReuse`).

## 2. Gap analysis (why a devnet block does not work yet)

**G1 — compact opcert header form (`opcertReuse: true`) — blocking.**
With reuse active *every* header is compact (gouroboros `verify_opcert.go` `ErrOpCertReuseForm`, `verify_block.go:1333`; `ledger/babbage/babbage.go` `BabbageOpCert.Compact`; `ledger/pq_opcert_reuse_test.go`):
- `issuer_vkey` field = **28-byte pool key hash** (`blake2b_224(coldVkeyObject)`), not the 901-byte object;
- opcert 4th element = **auth array**: `[]` (reuse — cert not carried) or `[[coldVkeyObject, coldSigObject]]` (introduction — cold key object + FN-DSA sig over `kes_vkey‖counter(u64 BE)‖kes_period(u64 BE)`);
- `sequenceNumber` / `kesPeriod` stay in the header (real values).
Our codec/validator/forge only implement the non-compact form.

**G2 — reuse validation needs an ancestor lookup.** `VerifyOpCertAuth`: introduction → verify `blake2b_224(coldVkey) == issuerHash` + cold sig; reuse (empty auth) → caller must find an **ancestor header that introduced exactly this certificate** (hot vkey + counter + kes period; gouroboros `LookupIntroducedOpCert`). Validator/orchestrator need a small per-chain map: poolHash → {hotVkey, counter, kesPeriod, introducedAt}.

**G3 — PQ blocks do not decode in the ledger pipeline.** `MultiEraBlock.fromCbor` is called on `[era, block]` in `src/consensus/workers/validationJob.ts` (`runBlockRulesJob`, `runBlockWitnessJob`), `src/consensus/blockHeaderParser.ts:461` (range verify), `ConsensusOrchestratooor.adoptLocalBlock` path, `src/db.ts` helpers, `utils/nonceReplay.ts` — ledger-ts `DijkstraHeader` rejects PQ/compact headers. Need a PQ block view: split `[8, [headerBytes, bodyBytes]]`, header via `decodePqHeader` (compact-aware), body decoded by ledger-ts (placeholder classical header trick or body-only decode), yielding the `MultiEraBlock`-shaped object the rules consume (`block.header`, `transactionBodies`, `transactionWitnessSets`, `auxiliaryDataMap`, `invalidTransactions`).

**G4 — transaction witnesses are not PQ-verified.** Gate on (gouroboros `common/pq.go` `ValidatePQWitnesses`): every vkey witness vkey/sig must be CIP-0206 **objects** (any signature alg; devnet wallet is ML-DSA-44), sig over the tx body hash; raw Ed25519 and Byron/bootstrap witnesses rejected. `src/consensus/rules/witnesses.ts` / `witnessJob` / `runBlockWitnessJob` are Ed25519-only; also confirm ledger-ts tx decode accepts ML-DSA-44 vkey lengths (2420-B sig, 1312-B vkey) — test with a real devnet tx fixture.

**G5 — gate-aware header facts / hashes.** `shelleyFacts` (`validationJob.ts` ~line 101) computes `issuerHash = blake2b_224(issuerPubKey)` — for the compact form the issuer field *is* the 28-byte pool hash (do not hash again). VRF key hash in pool registration/validation = `blake2b_256(LaV public-key object)` (Bursa `PQVRFKeyHash`), which `blake2b_256(vrfPubKey)` already yields once PQ objects are decoded; confirm the same in pool-registration ledger rules.

**G6 — devnet config bundle + custom network.** `src/config/<network>/` + settings `network` enum (`preview|preprod|mainnet|devnet`) have no Quantum Dingo entry; `hfcNode` derives epoch geometry from shelley-genesis (`epochLength`, `slotLength`, `securityParam`) and reads `TestDijkstraHardForkAtEpoch` / `ExperimentalHardForksEnabled` from `cardanoNodeConfigFile`. Verify custom geometry (`setCustomEpochGeometry` / `epochGeometry` in worker jobs) works for epoch 86400 slots / 1 s slots.

**G7 — BlockProducer is classical only.** `startBlockProducer` hard-codes Conway epoch table and era 6/7 and `eraIndexAt` from history; `BlockProducer` loads Ed25519 keys, calls `forgeBlock`, `checkOperationalCert`, `leaderSchedule.ts` (`vrf03Prove` ECVRF), `adoptLocalBlock` (non-PQ). PQ needs: era 8 from HFC history (`TestDijkstraHardForkAtEpoch: 0`), `keystorePq` loaders + `pqCheckOpcert`, LaV leader (`praosVrfInput` → `lav128fs.prove` 97 ms/slot → leader = `praosLeaderValue(128-B output)` = `pqLeaderValue`), `forgePqBlock` + compact header (intro on first block/rotation, reuse after), gate-driven KES (0xF102), and PQ `adoptLocalBlock`.

**G8 — pool onboarding (chain side).** Nothing in Gerolamo registers pools; use Bursa `pq-prototype` CLI (`internal/cli/pq_pool.go`: pool registration cert with PQ credential hashes, `NodeOperationalCertificatePQ_EXPERIMENTAL` opcert, pool ID = bech32 of blake2b_224(cold object), VRF key hash = blake2b_256(LaV object)) funded from a faucet ML-DSA-44 wallet; submit through our node's N2C. Stake: faucet 1M delegation to our pool (GitHub OAuth, epoch+2) — or self-delegate own funds.

**G9 — Bursa KES signing-key file (`[period, SumSecretKey.Data]` tree) not readable by our seed-only Sum6 scheme.** Either generate our own KES key from a 32-B seed (our scheme; write only the 32-B `kes.vkey` envelope for the cert) or port the Sum tree codec. Not blocking if we generate our own.

**G10 — the PQ primitives are Go WASM.** `src/pq/schemes/{fn_dsa,lav,sum6kes}.ts` call `src/pq/impl/pqgo.wasm` (top-level await + Go runtime; FN-DSA-512, LaV-128-FS, Sum6KES tree, plus the `fn_dsa` leaf of every KES). Required: **pure-TS ports** behind the same `SignatureScheme` / `KESPrimitive` interfaces (`src/pq/schemes/types.ts`): ML-DSA / SLH-DSA already pure TS (`@noble/post-quantum`), so only FN-DSA-512, LaV-128-FS and the Sum6KES tree are left. Sources: `src/pq/go/` (go-fn-dsa v0.3.0, gouroboros `internal/lav` C/RustCrypto-derived, gouroboros `kes` sum tree). Reference vectors already checked in: `src/pq/__vectors__/{pq-kats.json,lav-kats.rsp,kes_vectors.json}`. WASM may remain only as a local test oracle (never imported by runtime code).

---

## 3. Phases

### Phase P — pure-TS PQ primitives (no WASM)
**Objective:** no `*.wasm` import on any runtime path; same `SignatureScheme` / `KESPrimitive` interfaces and KATs.
**Files:** `src/pq/schemes/{fn_dsa,lav,sum6kes}.ts` (replace `pqwasm` calls), new `src/pq/ts/{fn_dsa512.ts, lav128fs.ts}` (or `src/pq/schemes/ts/*`), `src/pq/impl/` removed from runtime imports (`pqwasm.ts` test-oracle only), `package.json` unchanged (no new dep if possible; `@noble/post-quantum` only for ML-DSA/SLH).
1. **FN-DSA-512 (Falcon-512 / FIPS 206 draft):** keygen from 32-B seed (NTRU solve), sign (Gaussian sampler, randomized as now), verify. Port from `go-fn-dsa` (`src/pq/go/` has the Go source). Side-channel isn't critical for verification; signing must stay randomized (same KAT rule as now: verify golden signatures, then self round-trip).
2. **LaV-128-FS:** port gouroboros `internal/lav` (`src/pq/go/internal/lav`): params from 32-B seed, `publicKey`, `prove(paramSeed, keySeed, msg, coins)` (97 ms in Go — needs typed-array/bigint-free hot loop to stay fast), `verify(pk, msg, output, proof)`.
3. **Sum6KES tree:** the tree code already exists in TS (`sum6kes.ts`); swap the Go-leaf for the TS `fnDsa512` primitive (hashed-compact variant included — the devnet uses `0xF102`).
4. Port `src/pq/go/go.mod` references; drop the wasm build step from docs/scripts or keep `src/pq/go/` as `test-oracle/` only.
- **Gates:** `rg` finds no `pqwasm`/`.wasm` import under `src/**` non-test (oracle test may import it); all KATs in `src/pq/__vectors__/` pass; `bun test ./src/pq --timeout 30000` green; `tsc` clean. Perf targets recorded before D5 (dingo #7792 Go numbers in brackets): LaV verify ≤ 5 ms [4.1 ms], header validation budget ≤ 15 ms [8.7-9 ms mean], LaV prove measured [97 ms] (drives D5 lazy-vs-parallel: lazy 97 ms + build + sign fits the 1 s slot; 86,400-slot epoch precompute = 2.3 h), FN-DSA verify ≤ 0.5 ms [43 µs], KES sign at-period ≤ 10 ms [0.43 ms expanded leaf; ~10 ms seed-only — optionally cache the expanded leaf per period like Dingo].

### Phase D0 — Devnet fixtures (first, no code risk)
**Objective:** real bytes to develop against.
- Add `docs/pq/quantum-dingo/` (genesis bundle from the tarball, checksummed) — or `src/config/quantum-dingo/` directly in D3.
- Small one-off script (scratch, not committed): connect to `relay-1.quantum-dingo.uplc.dev:3001` (magic 165) with the existing n2n handshake + ChainSync, capture 20 headers + 5 full blocks (BlockFetch) including a pool-registration/opcert-introduction block if present → `src/conformance/__vectors__/quantum-dingo/{headers,blocks}.json`.
- Gate: fixture files exist; `decodePqHeader` fails on a real header with a clear "compact" error → snapshot of the real field shapes recorded in `docs/pq/DEVNET_NOTES.md`.

### Phase D1 — Compact opcert (opcertReuse) codec + validation
**Files:** `src/pq/header.ts`, `src/pq/headerVerify.ts`, `src/pq/header.ts` types, `src/consensus/BlockHeaderValidator.ts`.
1. Extend `PqHeaderBody`/codec with the compact variant (selected by `pqConfigFromGenesis` `opcertReuse`): issuer = 28-B `issuerKeyHash`; `opCert = [kesVkey(32), counter, kesPeriod, auth]`; `auth` = `[]` | `[[coldVkeyObj, sigObj]]`; strict decode/encode + roundtrip.
2. `verifyPqHeaderCrypto` → `verifyPqHeaderAuth(opCert, poolHash, gate)`: intro → `blake2b_224(coldVkeyObj) == issuerHash` + FN-DSA sig; reuse → return `{needsLookup: true}`.
3. Validator: accept an optional `opcertLookup` (interface `{ knows(poolHash, hotVkey, counter, kesPeriod): boolean; remember(...): void }`) — supplied by orchestrator/validation worker state; intro header records the cert, reuse header requires a match. Miss → false (keep fail-closed).
4. Tests: compact intro + reuse headers roundtrip/verify; wrong cold hash / tampered sig / unknown reuse reject; real devnet fixture headers decode and verify with gate from the devnet genesis (reuse headers pass once the intro block is remembered).
- Gate: `bun test ./src/pq ./src/consensus --timeout 30000` green; fixtures test committed.

### Phase D2 — PQ block view + PQ witnesses + gate-aware facts
**Files:** new `src/consensus/pqBlock.ts` (or extend `blockHeaderParser.ts`), `src/consensus/workers/validationJob.ts`, `src/consensus/rules/witnesses.ts`, `src/consensus/rules/leaderCheck.ts` / `leaderState`, `src/db.ts` call sites as needed.
1. `decodePqBlock(blockFetchBytes)` → object with `era: 8`, `block: { header: PqParsedHeader, transactionBodies, transactionWitnessSets, … }`; body via ledger-ts with placeholder classical header (same body bytes, 12-field classical header) then splice `block.header`; use wherever `MultiEraBlock.fromCbor` runs on gate-on networks (worker jobs get `pq: true` flag in `job.config`).
2. PQ witness verify in the witness pool: gate on → every vkey witness must be `isSignaturePublicKeyObject(vkey)` + `isSignatureObject(sig)` and verify over tx body hash via object alg (ML-DSA-44 etc.); reject bootstrap/Byron/Ed25519. Gate-off unchanged.
3. `shelleyFacts`: issuerHash = compact 28-B field directly (no re-hash); vrfKeyHash = blake2b_256(vrf object bytes). `leaderCheck` uses the same strings for pool lookup.
4. Tests: replay devnet block fixtures through `runBlockRulesJob` / witness job; tx with ML-DSA witness passes, flipped sig fails, Ed25519 witness rejected on gate-on; gate-off tests unchanged.
- Gate: `bun test ./src/consensus --timeout 30000` green (936+), harbor gate PASS.

### Phase D3 — Devnet config + sync node
**Files:** `src/config/quantum-dingo/{config.json, *-genesis.json, topology-public.json, node-config.json}`, `src/config/settings.ts` (network choices += `quantum-dingo`), `src/config/indexProfileDefaults.ts` if network profile needed, `src/utils/paths.ts` (network dir resolution), `hfcNode.ts` check.
- Copy the Dingo bundle; point `cardanoNodeConfigFile` at it (`ExperimentalHardForksEnabled: true`, `TestDijkstraHardForkAtEpoch: 0`); verify epoch geometry from shelley-genesis propagates to main thread + workers (`epochGeometry` in `validationJob`).
- Run: `bun src/index.ts --network quantum-dingo` (instance config: `dbPath`, `topologyFile` = public topology, no producer block) and sync from genesis.
- Gate: node reaches the devnet tip; tip slot/hash equals relay's (compare via own ChainSync tip or Dingo log); zero ledger/rule failures in log over ≥ 1 epoch; headers include compact reuse headers and pass.

### Phase D4 — Pool keys + registration + delegation (chain side)
**Files:** `src/pool/keystorePq.ts` (already has loaders; add Bursa-format WRITERS if we generate: `StakePoolSigningKeyPQ_fndsa512_EXPERIMENTAL`, `StakePoolVerificationKeyPQ_…`, `VrfSigningKeyPQ_lav128_…` / `VrfVerificationKey…`, `KesVerificationKeyPQ_sum6kes_fndsa512_…`, opcert encode), maybe `src/pool/pqOnboard.ts` helper/script.
1. Generate keys from seeds (cold FN-DSA, VRF LaV seed, KES seed 32 B) → write Bursa envelopes; issue opcert with `pqSignOpcert` (`NodeOperationalCertificatePQ_EXPERIMENTAL`); check `pqCheckOpcert`.
2. Faucet wallet: `bursa new --pq-alg ml-dsa-44 --network-magic 165` (or bean-wallet) → drip 10 000 tADA at quantum-dingo.uplc.dev (**Mike: GitHub OAuth**).
3. Pool registration tx: deposit 500 ADA + pledge, pool id = blake2b_224(cold object), vrf hash = blake2b_256(LaV pk object), reward account from a PQ stake key (ML-DSA-44), cold key witness (FN-DSA-512 signature object) — via Bursa PQ pool commands; submit through our node N2C (`LocalTxSubmission`).
4. Delegate stake: faucet 1M slot to our pool (**Mike, GitHub OAuth**; effective epoch+2) — or self-delegate from a 10k drip.
- Gate: pool appears on-chain (relay/Blockfrost query of pool id); `poolStakeForEpoch` in our DB returns σ > 0 for the effective epoch.

### Phase D5 — BlockProducer PQ wiring
**Files:** `src/pool/startBlockProducer.ts`, `src/pool/BlockProducer.ts`, `src/pool/leaderSchedule.ts` (or a `leaderSchedulePq.ts`), `src/pool/keystorePq.ts`, `src/config/settings.ts` producer keys config maybe `producer.pq` flag implicit from gate.
1. `startBlockProducer`: era from HFC history (era 8 with `TestDijkstraHardForkAtEpoch: 0`), `genesis` includes `pqCrypto`; gate on → construct PQ producer (keys via `keystorePq`: cold vkey object, VRF seed, KES seed, opcert), skip classical `checkOperationalCert`.
2. Leader: per-slot LaV prove (`lav128fs.prove(vrfSeed, keySeed, praosVrfInput(slot, nonce))`) + `isSlotLeader(praosLeaderValue(output), σ, activeSlotsCoeff)` — 97 ms proof per slot: lazy per tick (fits 1 s slot) or a worker precomputing the epoch schedule in parallel. Keep output/proof for the forge (reuse the same proof — no second prove).
3. Forge: `forgePqBlock` with gate cfg (kesAlgId 0xF102), opcert; **compact form**: issuer = pool hash, auth `[[coldVkeyObj, sigObj]]` on the first block / after rotation, `[]` afterwards (track introduction in the opcert state); `headerProtocolVersion {major:12, minor:0}`; block body assembly unchanged (raw tx bytes, `dijkstraBlockBodyFromSegments`).
4. Adopt: `adoptLocalBlock` → PQ block view + compact header validation (intro) → store → inbound relay serves it via ChainSync/BlockFetch (existing). `ghosted/stolen` logic unchanged.
5. Tests: fake-node unit test forge→`localRollForwardMessage`→`headerParser`→`validateHeader` for intro + reuse headers; full `forgePqBlock` block decodes via `decodePqBlock`; dry-run on the live devnet (`dryRun: true`) shows scheduled leader slots.
- Gate: **first block on the public devnet** — pool id appears as issuer; Dingo relay accepts it (block seen on next sync/explorer); our node's tip advances through our own block.

### Phase D6 — Rotation, KES, restart
- KES evolution across a 129600-slot period boundary (36 h) with 0xF102 objects (hashed compact) — verify header KES size 1755 B accepted by peers; rotate opcert with a new counter (new intro header after rotation, reuse after); restart from store (state file: one block per slot; no double forge).
- Optional: Bursa KES skey `[period, SumSecretKey.Data]` codec (G9) if operators should reuse Bursa key files directly; `operator.ts` PQ payment keys if we want Gerolamo-native tx building (defer; Bursa does onboarding).

---

## 4. Order of work (critical path)

`Phase P pure-TS primitives (parallel with D0/D1)` + `D0 fixtures` → `D1 compact codec/validation` → `D2 PQ blocks + witnesses` → `D3 config + sync to tip` → `D4 keys/registration/delegation (parallel with D3, Mike for faucet)` → `D5 producer wiring` (needs P done) → `D6 hardening`.

## 5. Verification gates

| Gate | Command / check |
|---|---|
| no WASM | `rg -n "pqwasm\\.ts|\\.wasm" src --glob '!*.test.ts'` → 0 hits; oracle test only |
| unit + conformance | `bun test ./src/pq ./src/consensus ./src/pool --timeout 30000`, `bun x tsc --noEmit -p tsconfig.json` |
| repo gate | `harbor gate gerolamo --repo "$PWD"` |
| sync | node log: no header/rule failures, tip == relay tip |
| producer (dry run) | scheduled leader slots printed for devnet epoch |
| producer (live) | block with our pool id on devnet, accepted by Dingo relay |

## 6. Risks / open questions

- **Compact form exactness**: `opcertReuse` semantics are pinned from gouroboros source + tests (`pq_opcert_reuse_test.go`, `babbage.go`), not yet from a live devnet header — D0 fixture confirms; if Dingo deviates, fix the codec against the fixture.
- **`opcertReuse: true` is on in the devnet genesis** — if our validator ignores reuse it rejects *every* devnet header; D1 is the critical phase.
- **Witness/ledger-ts lengths**: confirm ledger-ts tx decode tolerates ML-DSA-44 object vkey/sig sizes (test with a real devnet tx); if a ledger-ts class enforces 32-B, PQ tx decode needs a shim like D2's block view.
- **Leader schedule cost**: LaV prove is ~97 ms per slot in Go wasm (ECVRF is <1 ms) — with 86400 slots/epoch precomputing serially is ~2.3 h; lazy per-slot proving (1 s slot) or parallel worker is required; Dingo precomputes in parallel. A pure-TS LaV may be slower — Phase P measures prove time and that number decides lazy vs parallel.
- **Pure-TS FN-DSA-512 / LaV-128-FS ports** are the largest new-code risk: Falcon keygen + Gaussian sign and the lattice VRF in typed arrays (no BigInt in hot loops). Keep the wasm as a KAT oracle (golden vectors + cross-check tests) until the TS ports match; a divergence fails closed (verify false) rather than accepting bad blocks.
- **Faucet / delegation need GitHub OAuth and a 30-day-old GitHub account** — operator (Mike) action; 1M delegation slot availability is 28/32 at last check and only takes effect at epoch+2.
- **Pool registration tx** relies on Bursa PQ CLI formats (ML-DSA-44 wallet, FN-DSA cold witness); if Bursa CLI cannot target this, fallback is building the cert + witnesses with our own primitives + tx builder.
- **Custom epoch geometry** (86400/1 s) must be proven in the validation workers (`epochGeometry` job field) — D3 gate.
- **KES skey Bursa format** (Sum tree) not supported — we generate our own KES seed instead (G9), or port it later.
- Leios endorser blocks are off on this devnet (Dijkstra flags `leiosCertified=false`, `eb_announcement=null`).
