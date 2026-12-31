#!/usr/bin/env bash
# ============================================================================
# AEROBOARD-3D · Phase 2 — Blood verification gate and wasm build.
#
# Runs from anywhere inside the project. On the WSL box:
#   wsl bash -lc 'export PATH="$HOME/.blood/bin:$PATH" && cd /mnt/c/Projects/aeroboard-3d && bash scripts/build-blood.sh'
#
# Steps (any failure stops the pipeline):
#   1. blood check                     resolve and type-check blood/physics.blood
#   2. blood test                      physics suite (lift, tilt, AMO damping, walls, ...)
#   3. blood build --target wasm32-unknown-unknown --emit cdylib -> out/aeroboard_3d.wasm
#   4. embed the wasm as base64 into src/generated/ for the single-file app build
# ============================================================================
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
export PATH="$HOME/.blood/bin:$PATH"
# Blood's native test engine and wasm linking need Clang 16+ and wasm-ld.
# Point BLOOD_CC at a suitable clang if the default one is older.
if [ -z "${BLOOD_CC:-}" ] && [ -x /usr/lib/llvm-18/bin/clang ]; then
  export BLOOD_CC=/usr/lib/llvm-18/bin/clang
fi

command -v blood >/dev/null || { echo "blood not found on PATH (expected \$HOME/.blood/bin)" >&2; exit 1; }
echo "== $(blood --version | head -1)"

cd "$ROOT/blood"

echo "== 1/4 blood check"
blood check

echo "== 2/4 blood test"
blood test

echo "== 3/4 blood build -> out/aeroboard_3d.wasm"
mkdir -p "$ROOT/out"
blood build --target wasm32-unknown-unknown --emit cdylib -o "$ROOT/out/aeroboard_3d.wasm"

echo "== 4/4 embed for the single-file app"
cd "$ROOT"
node scripts/embed-blood-wasm.mjs

echo "== done: out/aeroboard_3d.wasm ($(wc -c < "$ROOT/out/aeroboard_3d.wasm") bytes)"
