# MEMORY — why, not what

Committed on purpose. The git log says what changed; this says why the other option was rejected, what was already
tried, and which trap this environment hides.

**Append-only.** Add lines. Never rewrite or delete one — a memory that can be edited to fit today's story is worse
than no memory, and the run fails when a line disappears.

Sections: **Decisions** (chosen, with the reason), **Dead ends** (tried, failed, do not retry), **Gotchas**
(environment traps), **Open questions** (unresolved, for a human).


## Decisions
- 2026-12-05 · bakon · 2026-12-05 mainnet minting waits on a mainnet from-genesis replay to the first MIR (epoch 211) and a real dry-run leader slot, not on the snapshot soak: a certified 221 GB snapshot proves the anchored state, not 14.3 M blocks of history.
- 2026-12-05 · bakon · 2026-12-05 the mainnet chunk store already holds the full immutable history (9,484 chunks), so the mainnet replay reads it read-only through serve-chain instead of re-downloading 200+ GB.

## Dead ends


## Gotchas
- 2026-12-05 · bakon · 2026-12-05 'certificates survive rollback' was stale for the LMDB store: the per-block diff is a generic before-image log and every cert writer uses it. Slice 27 is proof-only; the sqlite shadow journal is the real gap (slice 28).

## Open questions
