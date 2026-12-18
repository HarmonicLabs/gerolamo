#!/usr/bin/env bash
# Builds the AOT standalone binary with a pinned Bun canary.
# The canary tag is rolling, so the pin is the zip's sha256 (pinned 2026-12-18).
# Usage: scripts/build-aot.sh [outfile, default dist/gerolamo-aot]
set -euo pipefail
BUN_CANARY_SHA256=2511adf21df38450bdbaa7d575125f848bc19e8ae5f2d15e80ac4d9b45bdbef1  # canary rolls - refresh from the release asset digest if the check fails
out=${1:-dist/gerolamo-aot}
tmp=$(mktemp -d)
curl -fsSL https://github.com/oven-sh/bun/releases/download/canary/bun-linux-x64.zip -o "$tmp/bun.zip"
echo "$BUN_CANARY_SHA256  $tmp/bun.zip" | sha256sum -c -
python3 -m zipfile -e "$tmp/bun.zip" "$tmp"
chmod +x "$tmp/bun-linux-x64/bun"
echo "bun canary version: $("$tmp/bun-linux-x64/bun" --version)  zip sha256: $BUN_CANARY_SHA256"
mkdir -p "$(dirname "$out")"
"$tmp/bun-linux-x64/bun" build --compile --aot ./src/index.ts --outfile "$out" --asset package.json
echo "build id: $(sha256sum "$out" | cut -d' ' -f1)"
rm -rf "$tmp"
