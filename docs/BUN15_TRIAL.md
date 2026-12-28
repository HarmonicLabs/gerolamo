# Bun 1.5 stable trial (2026-12-18)

Trial run in an isolated worktree (HEAD c73bdb6, one docs commit above 8156b5d). The main repo changed only this doc and `scripts/build-aot.sh`.

## Verdict

Stable Bun v1.5.0 is green for typecheck, full `./src` tests, and AOT compile. `scripts/build-aot.sh` now pins the stable release asset digest and uses `bun compile`.

## Release and install

| item | value |
| --- | --- |
| tag | `bun-v1.5.0` (published 2026-12-18T22:02:22Z, prerelease false) |
| asset | `bun-linux-x64.zip`, 79,855,488 bytes |
| sha256 | `a88270d43012c3dd0bf41f1977af753851c383b179c889ae1dba822c43533b8e` |
| version | bun 1.5.0 |
| install | `bun install --frozen-lockfile --ignore-scripts` -> 66 packages (postinstall skipped) |
| typescript | 5.9.3 pinned in node_modules |

## Gates

| check | command | result |
| --- | --- | --- |
| tsc | `bun x tsc --noEmit -p tsconfig.json` | PASS, exit 0, 6.31s |
| local tsc | `./node_modules/.bin/tsc --noEmit -p tsconfig.json` | PASS, exit 0, 6.28s |
| full tests | `bun test ./src --timeout 30000` | PASS, exit 0, 83.2s: 1721 pass, 30 skip, 0 fail, 1751 across 273 files |
| bun check | `bun check src` | FAIL (config): 5 TS5102/TS5108/TS5090 errors in tsconfig.json, checked 0 of 637 files |
| bun lint | `bun lint ./src` | FAIL (config): exit 2, missing `@typescript-eslint/recommended` from .eslintrc.json |

`bun check` targets TypeScript 7.1 and rejects this repo's tsconfig: `downlevelIteration` removed, `alwaysStrict=false` removed, `moduleResolution=node10` removed, `baseUrl` removed, non-relative paths disallowed. Not fixed in this trial. `bun lint` was not fixed either (the eslint packages are not installed).

## AOT compile

Working command: `bun compile ./src/index.ts --outfile dist/bun15-aot --asset package.json` (exit 0, 2.41s). Legacy form `bun build --compile --aot ./src/index.ts --outfile dist/bun15-aot-classic --asset package.json` also works (exit 0, 2.46s), produces the same 114,232,208-byte binary (114.2 MB) with a different build id. `--asset package.json` is required for buildInfo.

Warnings (same on both commands):

- TS100058: runtime-constrained regex at `src/api/blockfrost/routes/assets.ts:118`
- TS100098: missing assets `src/config/preview/conway-genesis.json` and `src/config/preview/shelley-genesis.json` read at `src/network/n2c/lsq/queries.ts:106`
- TS100173: `"."` disk lookup at `src/utils/buildInfo.ts:27`
- note: 1 regex in `@harmoniclabs/mithril-ts` compiles at run time

## Smoke (`start-gerolamo --help`)

| binary | rc | median wall | median maxrss |
| --- | --- | --- | --- |
| `dist/bun15-aot` (`bun compile`) | 0 | 0.99s | 256 MB |
| `dist/bun15-aot-classic` (`bun build --compile --aot`) | 0 | 1.11s | 255 MB |
| `bun src/index.ts` JIT | 0 | 1.74s | 370 MB |

`--version` is not a known option (`error: unknown option '--version'`, rc 1); use `--help` for smoke.

## Bun 1.5 breaking changes relevant to Gerolamo

- `Bun.serve()` defaults to production unless `--hot` or `--watch`; development mode needs `--hot`.
- `bun build` defaults to production (minify still opt-in); use `--development` for dev builds.
- Async assertions in `bun test` (`.resolves`, `.rejects`, `toThrow()` on an async function) now return promises and need `await`; the full suite passes unchanged.
- `bun test` now runs Vitest-style files and hoists `vi.mock`/`jest.mock`; the suite still has 0 failures.
- `bun check` follows TypeScript 7.1 (default target es2026) and rejects this repo's tsconfig as noted above.
- Executables from `bun build --compile` are bigger in 1.5; `--trim` is optional and not used here.
- `bun compile`, `bun lint`, `bun fmt` are built-in commands now.

## scripts/build-aot.sh

Pinned to stable tag `bun-v1.5.0`, asset sha256 `a88270d43012c3dd0bf41f1977af753851c383b179c889ae1dba822c43533b8e`; build command is `bun compile ./src/index.ts --outfile "$out" --asset package.json`. The rolling canary URL and prior pin remain in a fallback comment.

## Caveats

- Trial install skipped desktop/dashboard postinstall (`--ignore-scripts`); root `./src` tests and AOT do not need them.
- Verified by typecheck, full src suite, AOT compile and `--help` smoke only; no live sync soak or full node run.
