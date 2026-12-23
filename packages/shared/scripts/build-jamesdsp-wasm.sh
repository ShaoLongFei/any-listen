#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/../../.." && pwd)"
JDSP_DIR="$ROOT_DIR/packages/shared/vendor/libjamesdsp"
OUT_DIR="$ROOT_DIR/packages/view-main/src/plugins/player/jamesdsp"

mkdir -p "$OUT_DIR"

if ! command -v emcc >/dev/null 2>&1; then
  echo "Error: emcc (Emscripten) is not installed or not in PATH." >&2
  exit 1
fi

SOURCES=()
while IFS= read -r src; do
  SOURCES+=("$src")
done < <(find "$JDSP_DIR/jdsp" -name '*.c' | sort)

SOURCES+=(
  "$JDSP_DIR/jdsp_anylisten_bridge.c"
  "$JDSP_DIR/PrintfStdOutExtension.c"
  "$JDSP_DIR/EELStdOutExtension.c"
  "$JDSP_DIR/JdspImpResToolbox.c"
)

EXPORTED_FUNCTIONS='["_malloc","_free","_al_jdsp_create","_al_jdsp_destroy","_al_jdsp_set_sample_rate","_al_jdsp_set_enabled","_al_jdsp_set_eq","_al_jdsp_set_bass_boost","_al_jdsp_set_stereo_wide","_al_jdsp_set_crossfeed","_al_jdsp_set_reverb","_al_jdsp_set_tube","_al_jdsp_set_post_gain","_al_jdsp_set_limiter","_al_jdsp_load_ir","_al_jdsp_set_convolver_enabled","_al_jdsp_process_float_planar"]'

echo "==> Compiling libjamesdsp to WebAssembly..."
emcc -std=gnu11 -O3 -fno-math-errno -fno-trapping-math -w \
  -DLIBJAMESDSP_PLUGIN \
  -DCUSTOM_CMD \
  -Dprintf=redirected_printf \
  -DANDROID_LOG_INFO=0 \
  -I"$JDSP_DIR" \
  -I"$JDSP_DIR/jdsp" \
  "${SOURCES[@]}" \
  -lm \
  -s WASM=1 \
  -s MODULARIZE=1 \
  -s EXPORT_ES6=0 \
  -s EXPORT_NAME=createJamesDspModule \
  -s ENVIRONMENT=web,worker,shell \
  -s MIN_CHROME_VERSION=100 \
  -s MIN_SAFARI_VERSION=150000 \
  -s MIN_FIREFOX_VERSION=100 \
  -s ALLOW_MEMORY_GROWTH=1 \
  -s INITIAL_MEMORY=33554432 \
  -s STACK_SIZE=1048576 \
  -s NO_EXIT_RUNTIME=1 \
  -s FILESYSTEM=0 \
  -s EXPORTED_FUNCTIONS="$EXPORTED_FUNCTIONS" \
  -s EXPORTED_RUNTIME_METHODS='["HEAPF32","HEAPF64"]' \
  -o "$OUT_DIR/jamesdsp-wasm.js"

# Prepend eslint-disable, strip CJS/AMD tail, and emit clean ESM export (safe in AudioWorkletGlobalScope)
node -e '
const fs = require("fs");
const p = process.argv[1];
let s = fs.readFileSync(p, "utf8");
s = s.replace(/if\(typeof exports==="object"&&typeof module==="object"\)\{[\s\S]*?\}\s*else if\(typeof define==="function"&&define\["amd"\]\)define\(\[\],\(\)=>createJamesDspModule\);?/g, "");
fs.writeFileSync(p, "/* eslint-disable */\n" + s + "\nexport default createJamesDspModule;\n");
' "$OUT_DIR/jamesdsp-wasm.js"

ls -lh "$OUT_DIR/jamesdsp-wasm.js" "$OUT_DIR/jamesdsp-wasm.wasm"
echo "==> Done: $OUT_DIR/jamesdsp-wasm.{js,wasm}"
