#!/bin/sh
# Verify and build aeroboard-3d. POSIX sh; run from anywhere.
#
#   wsl bash -lc 'export PATH="$HOME/.blood/bin:$PATH" && cd /mnt/c/Projects/aeroboard-3d && sh scripts/verify.sh'
#   sh scripts/verify.sh
#
# Gate: blood check -> blood test -> wasm32 cdylib -> npm run build.
set -eu

root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$root"

if ! command -v blood >/dev/null 2>&1 && [ -x "$HOME/.blood/bin/blood" ]; then
  PATH="$HOME/.blood/bin:$PATH"
  export PATH
fi
if ! command -v blood >/dev/null 2>&1; then
  echo "blood not found on PATH or in \$HOME/.blood/bin." >&2
  echo "Install: curl -fsSL https://raw.githubusercontent.com/anomalyco/blood/HEAD/tools/install/install.sh | sh" >&2
  exit 127
fi

# Blood 0.0.28 needs Clang 16+ (opaque-pointer IR) and a wasm32-capable wasm-ld.
tool_major() {
  # First dotted number in the tool's version banner (2nd line for wasm-ld).
  "$1" --version 2>/dev/null | tr -d '\r' | grep -Eo '[0-9]+\.[0-9]+(\.[0-9]+)?' | head -n 1 | cut -d. -f1
}

if [ -z "${BLOOD_CC:-}" ]; then
  # Blood 0.0.28 emits opaque-pointer LLVM IR: Clang 16 or newer is required.
  for cand in clang clang-20 clang-19 clang-18 clang-17 clang-16; do
    path=$(command -v "$cand" 2>/dev/null) || continue
    ver=$(tool_major "$path")
    if [ -n "${ver:-}" ] && [ "$ver" -ge 16 ]; then
      BLOOD_CC=$path
      export BLOOD_CC
      break
    fi
  done
fi
if [ -z "${BLOOD_WASM_LD:-}" ]; then
  # wasm-ld must share the LLVM major version with Clang, otherwise it cannot
  # read the emitted bitcode (LLVM 14 reports "Opaque pointers are only
  # supported in -opaque-pointers mode").
  cc_major=$(tool_major "${BLOOD_CC:-clang}" || true)
  fallback=""
  for cand in wasm-ld wasm-ld-20 wasm-ld-19 wasm-ld-18 wasm-ld-17 wasm-ld-16; do
    path=$(command -v "$cand" 2>/dev/null) || continue
    ver=$(tool_major "$path")
    [ -n "${ver:-}" ] || continue
    [ -z "$fallback" ] && fallback=$path
    if [ -z "${cc_major:-}" ] || [ "$ver" -ge "$cc_major" ]; then
      if [ -z "${cc_major:-}" ] || [ "$ver" = "$cc_major" ]; then
        BLOOD_WASM_LD=$path
        export BLOOD_WASM_LD
        break
      fi
    fi
  done
  if [ -z "${BLOOD_WASM_LD:-}" ] && [ -n "$cc_major" ] && [ "$cc_major" -lt 16 ]; then
    BLOOD_WASM_LD=$fallback
    export BLOOD_WASM_LD
  fi
fi

: "${BLOOD_CC:?Clang 16+ not found; install clang-18/lld-18 or set BLOOD_CC=/path/to/clang}"
: "${BLOOD_WASM_LD:?wasm-ld not found; install lld or set BLOOD_WASM_LD=/path/to/wasm-ld}"

if [ "$(tool_major "$BLOOD_WASM_LD" || echo 0)" -lt 16 ] && [ "$(tool_major "$BLOOD_CC" || echo 0)" -ge 16 ]; then
  echo "wasm-ld at $BLOOD_WASM_LD is LLVM $(tool_major "$BLOOD_WASM_LD"); it must match Clang $(tool_major "$BLOOD_CC") or newer." >&2
  echo "Install lld-18 (e.g. apt install lld-18, dnf install lld) or set BLOOD_WASM_LD=/path/to/wasm-ld-18." >&2
  exit 1
fi

echo "== blood: $(blood --version)"
echo "== cc: $BLOOD_CC"
echo "== wasm-ld: $BLOOD_WASM_LD"

echo "== blood check"
(cd blood-core && blood check)

echo "== blood test"
(cd blood-core && blood test)

echo "== blood build --target wasm32 --emit cdylib"
(cd blood-core && blood build aeroboard.core --target wasm32 --emit cdylib -o "$root/src/core/aeroboard_core.wasm")
ls -l src/core/aeroboard_core.wasm

echo "== npm run build"
npm run build

echo "== done"
echo "Open:   $root/dist/index.html  (Brave, file://)"
echo "Serve:  python3 -m http.server 4173 --directory \"$root/dist\"  ->  http://localhost:4173/"
