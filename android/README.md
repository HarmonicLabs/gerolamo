# Gerolamo Android APK

One APK runs the Gerolamo node and the Electrobun UI on Android, no desktop and no Termux.

## How it fits together

- **One Bun binary, two modes** (`android/entry.ts` -> `bun-linux-<arch>-android`):
  invoked with no command it starts the UI shell (`desktop/src/bun/mobile.ts`: static UI +
  `POST /rpc` + `GET /health` on `127.0.0.1:3080`); invoked with a gerolamo subcommand
  (`start-gerolamo`, `mithril-bootstrap`, ...) it runs the node CLI. The shell spawns the
  same binary for the node, so the node CLI path is reused unchanged.
- **UI**: the same Solid bundle the Electrobun window loads (`desktop src/mainview` built by
  vite). `desktop/src/mainview/lib/rpc.ts` falls back to `POST rpc` on the page origin when
  there is no Electrobun bridge (Electrobun `views://` keeps using postMessage).
- **RPC handlers**: `desktop/src/bun/handlers.ts` is shared by the Electrobun side
  (`index.ts`) and the Android shell, so both surfaces expose the same methods.
- **Native side** (`android/app`): `GerolamoService` (foreground service) unpacks
  `assets/root.zip` (built UI + `src/config/**`) into app files (re-extracted whenever the
  installed APK changes, via `lastUpdateTime`), then execs `libgerolamo.so` from
  `nativeLibraryDir` with `HOME`/`GEROLAMO_ANDROID_ROOT`/`GEROLAMO_ANDROID_LIBDIR`.
  `MainActivity` is a WebView wrapped in a FrameLayout padded by the system-bar insets
  (targetSdk 35 draws edge-to-edge) that waits for port 3080 and loads the UI.
  `liblmdb.so` (NDK build of LMDB 0.9.33, `-DMDB_USE_ROBUST=0` because bionic has no
  robust mutexes) sits beside it and is passed to the node with `--lmdb-lib`.
- **Lifecycle**: the shell's `hydrate()` autostarts a node that was running when the app
  was killed (same as the Electrobun side). `GEROLAMO_ANDROID_NO_AUTOSTART=1` disables it
  (tests).
- **Phone layout**: `desktop/src/mainview/Index.css` `@media (max-width: 767px)` turns the
  desktop sidebar into a horizontally scrollable bottom tab bar, wraps the header and drops
  the main padding to 12 px. The same bundle still renders the desktop layout at >= 768 px.
- **Build outputs** are not committed: `jniLibs/`, `assets/`, `app/build/`.

## Build

Needs bun, JDK 17-21 (`JAVA_HOME`), Android SDK + NDK (`ANDROID_HOME`):

```bash
JAVA_HOME=/path/to/jdk ANDROID_HOME=/path/to/android-sdk bun run android:apk
# -> dist/gerolamo-android.apk  (arm64-v8a + x86_64; ABIS="arm64-v8a" for phones only)
```

Install: `adb install -r dist/gerolamo-android.apk`.

## Notes / limits

- The APK contains both ABI binaries stored uncompressed (~256 MB universal; `ABIS=arm64-v8a`
  for a ~170 MB phones-only APK).
- Workers (`new Worker(new URL("./x.ts", import.meta.url))`) are shipped as pre-bundled
  `--asset` files named after the worker (`explorerWorker.ts`, ...) because in a
  `bun build --compile --target ...` binary `$bunfs/root/<worker>.ts` only resolves when the
  file is an asset (plain `bun compile` cannot cross-compile).
- Mithril bootstrap (`mithril-bootstrap`) has no `--lmdb-lib` flag of its own; the node's
  `start-gerolamo` path is the tested one on Android.
- The foreground service keeps the node alive when the activity is backgrounded; stopping
  the node from the UI stops the child process.
