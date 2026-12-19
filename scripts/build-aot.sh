#!/usr/bin/env bash
# Builds the AOT standalone binary with pinned stable Bun v1.5.0.
# The release tag bun-v1.5.0 is fixed; the pin is still the zip's sha256 (pinned 2026-12-18).
# Canary fallback if stable regresses: https://github.com/oven-sh/bun/releases/download/canary/bun-linux-x64.zip (rolling; pin its asset digest, previous pin 2511adf2...)
# Usage: scripts/build-aot.sh [outfile, default dist/gerolamo-aot]
set -euo pipefail
BUN_STABLE_SHA256=a88270d43012c3dd0bf41f1977af753851c383b179c889ae1dba822c43533b8e  # bun-v1.5.0 bun-linux-x64.zip asset digest
out=${1:-dist/gerolamo-aot}
tmp=$(mktemp -d)
curl -fsSL https://github.com/oven-sh/bun/releases/download/bun-v1.5.0/bun-linux-x64.zip -o "$tmp/bun.zip"
echo "$BUN_STABLE_SHA256  $tmp/bun.zip" | sha256sum -c -
python3 -m zipfile -e "$tmp/bun.zip" "$tmp"
chmod +x "$tmp/bun-linux-x64/bun"
echo "bun version: $("$tmp/bun-linux-x64/bun" --version)  zip sha256: $BUN_STABLE_SHA256"
mkdir -p "$(dirname "$out")"
"$tmp/bun-linux-x64/bun" compile ./src/index.ts --outfile "$out" --asset package.json
echo "build id: $(sha256sum "$out" | cut -d' ' -f1)"
rm -rf "$tmp"
