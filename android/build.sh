#!/usr/bin/env bash
# Builds the single Gerolamo Android APK: one Bun-compiled binary (node + UI
# shell), liblmdb built with the NDK, the Electrobun UI bundle (assets/root.zip)
# and the Android shell (app/). Output: dist/gerolamo-android.apk
#
# Needs: bun, ANDROID_HOME + NDK, JAVA_HOME (JDK 17-21). ABIS defaults to
# arm64-v8a x86_64 (x86_64 for emulators); override e.g. ABIS="arm64-v8a".
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
ANDROID_DIR="$ROOT/android"
APP="$ANDROID_DIR/app/src/main"
WORK="$ROOT/dist/android"
JNI="$APP/jniLibs"
ASSETS="$APP/assets"
ANDROID_HOME="${ANDROID_HOME:-$HOME/Android/Sdk}"
export ANDROID_HOME
ABIS="${ABIS:-arm64-v8a x86_64}"
LMDB_VERSION=LMDB_0.9.33

die() { echo "build-android: $*" >&2; exit 1; }
[ -d "$ANDROID_HOME" ] || die "ANDROID_HOME=$ANDROID_HOME not found"
NDK="${ANDROID_NDK_HOME:-$(ls -d "$ANDROID_HOME"/ndk/* 2>/dev/null | sort -V | tail -1)}"
[ -n "${NDK:-}" ] && [ -d "$NDK" ] || die "Android NDK not found under $ANDROID_HOME/ndk"
CLANG="$NDK/toolchains/llvm/prebuilt/linux-x86_64/bin/clang"
export PATH="$HOME/.bun/bin:$PATH"

abi_bun_arch() { case "$1" in arm64-v8a) echo aarch64 ;; x86_64) echo x64 ;; *) die "unknown abi $1" ;; esac; }
abi_clang_target() { case "$1" in arm64-v8a) echo aarch64-linux-android28 ;; x86_64) echo x86_64-linux-android28 ;; *) die "unknown abi $1" ;; esac; }

rm -rf "$WORK" "$JNI" "$ASSETS"
mkdir -p "$WORK/root" "$WORK/workers" "$JNI" "$ASSETS"

echo "==> UI bundle (desktop vite build)"
rm -rf "$ROOT/desktop/dist"
(cd "$ROOT/desktop" && bun x vite build >/dev/null)
cp -r "$ROOT/desktop/dist" "$WORK/root/ui"

echo "==> root.zip (UI + bundled network configs)"
mkdir -p "$WORK/root/src"
cp -r "$ROOT/src/config" "$WORK/root/src/config"
cp "$ROOT/package.json" "$WORK/root/package.json"
(cd "$WORK/root" && zip -qr "$ASSETS/root.zip" .)

echo "==> worker bundles (new Worker(new URL('./x.ts', import.meta.url)) resolves them in \$bunfs)"
WORKER_ASSETS=()
for w in src/db/minibf/explorerWorker.ts src/consensus/workers/validationWorker.ts src/pool/scheduleWorker.ts src/mithril/extractWorker.ts; do
  n=$(basename "$w")
  bun build --target=bun "$ROOT/$w" --outfile "$WORK/workers/$n" >/dev/null
  WORKER_ASSETS+=(--asset "$WORK/workers/$n")
done

for abi in $ABIS; do
  bunarch=$(abi_bun_arch "$abi")
  echo "==> libgerolamo.so ($abi, Bun $bunarch-android)"
  bun build --compile --target="bun-linux-$bunarch-android" "$ROOT/android/entry.ts" \
    --outfile "$JNI/$abi/libgerolamo.so" \
    --asset "$ROOT/package.json" "${WORKER_ASSETS[@]}" >/dev/null
done

if [ ! -d "$WORK/lmdb" ]; then
  echo "==> liblmdb source ($LMDB_VERSION)"
  mkdir -p "$WORK/lmdb"
  curl -fsSL "https://github.com/LMDB/lmdb/archive/refs/tags/$LMDB_VERSION.tar.gz" | tar xz -C "$WORK/lmdb" --strip-components=1
fi
for abi in $ABIS; do
  echo "==> liblmdb.so ($abi)"
  target=$(abi_clang_target "$abi")
  # Android bionic has no robust mutexes (same -DMDB_USE_ROBUST=0 lmdb master sets for __ANDROID__)
  "$CLANG" --target="$target" -shared -O2 -fPIC -DMDB_USE_ROBUST=0 \
    -o "$JNI/$abi/liblmdb.so" \
    "$WORK/lmdb/libraries/liblmdb/mdb.c" "$WORK/lmdb/libraries/liblmdb/midl.c"
done

echo "==> gradle assembleDebug"
echo "sdk.dir=$ANDROID_HOME" > "$ANDROID_DIR/local.properties"
(cd "$ANDROID_DIR" && ./gradlew --no-daemon -q assembleDebug)

cp "$ANDROID_DIR/app/build/outputs/apk/debug/app-debug.apk" "$ROOT/dist/gerolamo-android.apk"
ls -lh "$ROOT/dist/gerolamo-android.apk"
sha256sum "$ROOT/dist/gerolamo-android.apk"
