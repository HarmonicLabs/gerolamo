# Quantum-resistant Gerolamo — progress tracker

Branch: `feat/quantum-resistant` (worktree `/media/bakon/data/Dev/HarmonicLabs/gerolamo-pq`, base `origin/master` `ce21df4`)
Plan: `docs/pq/PLAN.md`

| Phase | Status | Notes |
| --- | --- | --- |
| 0 Spec pin + conformance matrix | done | Conformance contract in PLAN.md §2; Dingo #7792 open; pins dingo `a44c5f9a`, gouroboros `ab1345fc`, bursa `84217129` |
| 1 PQ primitives (+ KATs) | todo | options: noble / Bun native / WASM (go-fn-dsa, lav-go) |
| 2 `src/pq/object.ts` CIP-0206 codec | todo | |
| 3 genesis `pqCrypto` gate | todo | |
| 4 pool keys / opcert / KES | todo | |
| 5 header parse / validate / forge | todo | |
| 6 witnesses / credentials | todo | |
| 7 PQ devnet genesis + multi-pool run | todo | |
| 8 measurement + conformance report | todo | |
| 9 Leios votes (defer) | todo | only with Leios on Gerolamo |

## Next action
Phase 1 spike: pick implementations for ML-DSA-44, SLH-DSA-SHA2-128s, FN-DSA-512, LaV-128-FS and Sum6KES-FN-DSA; wire known-answer vectors from gouroboros `pq-prototype`.
