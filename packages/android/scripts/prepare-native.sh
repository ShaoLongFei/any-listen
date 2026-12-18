#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ANDROID_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
CACHE_DIR="$ANDROID_DIR/.cache"
JNILIBS_DIR="$ANDROID_DIR/app/src/main/jniLibs/arm64-v8a"
NODE_MOBILE_VERSION="v18.20.4"
BETTER_SQLITE3_VERSION="11.10.0"

mkdir -p "$CACHE_DIR" "$JNILIBS_DIR"

# 1. Resolve Android NDK (prefer NDK 27+ whose libc++_shared.so exports __emutls_get_address for libnode.so)
SDK_ROOT="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Library/Android/sdk}}"
NDK_DIR=""
for candidate in \
  "${ANDROID_NDK_HOME:-}" \
  "$SDK_ROOT/ndk/27.0.12077973" \
  "$SDK_ROOT/ndk/28.0.12674087" \
  "$SDK_ROOT/ndk/24.0.7856742"
do
  if [ -n "$candidate" ] && [ -d "$candidate/toolchains/llvm/prebuilt" ]; then
    NDK_DIR="$candidate"
    break
  fi
done
if [ -z "$NDK_DIR" ]; then
  echo "ERROR: Android NDK not found under $SDK_ROOT/ndk" >&2
  exit 1
fi
TOOLCHAIN="$(find "$NDK_DIR/toolchains/llvm/prebuilt" -maxdepth 1 -mindepth 1 -type d | head -n 1)"
CC="$TOOLCHAIN/bin/aarch64-linux-android24-clang"
CXX="$TOOLCHAIN/bin/aarch64-linux-android24-clang++"
READELF="$TOOLCHAIN/bin/llvm-readelf"
echo "==> Using NDK: $NDK_DIR ($TOOLCHAIN)"

# 2. Download & unpack nodejs-mobile v18.20.4
NODE_ZIP="$CACHE_DIR/nodejs-mobile-${NODE_MOBILE_VERSION}-android.zip"
NODE_DIR="$CACHE_DIR/nodejs-mobile"
if [ ! -f "$NODE_DIR/bin/arm64-v8a/libnode.so" ]; then
  if [ ! -f "$NODE_ZIP" ]; then
    echo "==> Downloading nodejs-mobile ${NODE_MOBILE_VERSION}..."
    curl -fSL -o "$NODE_ZIP" \
      "https://github.com/nodejs-mobile/nodejs-mobile/releases/download/${NODE_MOBILE_VERSION}/nodejs-mobile-${NODE_MOBILE_VERSION}-android.zip"
  fi
  rm -rf "$NODE_DIR"
  unzip -q -o "$NODE_ZIP" -d "$NODE_DIR"
fi

cp -f "$NODE_DIR/bin/arm64-v8a/libnode.so" "$JNILIBS_DIR/libnode.so"
echo "==> Installed libnode.so -> $JNILIBS_DIR/libnode.so"

# 3. Download & unpack better-sqlite3@11.10.0 (Node 18 ABI v108 compatible)
BSQL_SRC="$CACHE_DIR/better-sqlite3-src"
if [ ! -f "$BSQL_SRC/src/better_sqlite3.cpp" ]; then
  echo "==> Downloading better-sqlite3@${BETTER_SQLITE3_VERSION}..."
  (
    cd "$CACHE_DIR"
    rm -rf package "$BSQL_SRC"
    npm pack "better-sqlite3@${BETTER_SQLITE3_VERSION}" >/dev/null
    tar -xzf "better-sqlite3-${BETTER_SQLITE3_VERSION}.tgz"
    mv package "$BSQL_SRC"
  )
fi

# 4. Cross-compile better-sqlite3 for Android arm64-v8a against nodejs-mobile v18.20.4
BUILD_OBJ_DIR="$CACHE_DIR/better-sqlite3-build-arm64"
OUT_SO="$JNILIBS_DIR/libbetter_sqlite3.so"

if [ ! -f "$OUT_SO" ] || [ "${FORCE_REBUILD_NATIVE:-0}" = "1" ]; then
  mkdir -p "$BUILD_OBJ_DIR"

  SQLITE_DEFINES=(
    -DHAVE_INT16_T=1
    -DHAVE_INT32_T=1
    -DHAVE_INT8_T=1
    -DHAVE_STDINT_H=1
    -DHAVE_UINT16_T=1
    -DHAVE_UINT32_T=1
    -DHAVE_UINT8_T=1
    -DHAVE_USLEEP=1
    -DSQLITE_DEFAULT_CACHE_SIZE=-16000
    -DSQLITE_DEFAULT_FOREIGN_KEYS=1
    -DSQLITE_DEFAULT_MEMSTATUS=0
    -DSQLITE_DEFAULT_WAL_SYNCHRONOUS=1
    -DSQLITE_DQS=0
    -DSQLITE_ENABLE_COLUMN_METADATA
    -DSQLITE_ENABLE_DBSTAT_VTAB
    -DSQLITE_ENABLE_DESERIALIZE
    -DSQLITE_ENABLE_FTS3
    -DSQLITE_ENABLE_FTS3_PARENTHESIS
    -DSQLITE_ENABLE_FTS4
    -DSQLITE_ENABLE_FTS5
    -DSQLITE_ENABLE_GEOPOLY
    -DSQLITE_ENABLE_JSON1
    -DSQLITE_ENABLE_MATH_FUNCTIONS
    -DSQLITE_ENABLE_RTREE
    -DSQLITE_ENABLE_STAT4
    -DSQLITE_ENABLE_UPDATE_DELETE_LIMIT
    -DSQLITE_LIKE_DOESNT_MATCH_BLOBS
    -DSQLITE_OMIT_DEPRECATED
    -DSQLITE_OMIT_PROGRESS_CALLBACK
    -DSQLITE_OMIT_SHARED_CACHE
    -DSQLITE_OMIT_TCL_VARIABLE
    -DSQLITE_SOUNDEX
    -DSQLITE_THREADSAFE=2
    -DSQLITE_TRACE_SIZE_LIMIT=32
    -DSQLITE_USE_URI=0
  )

  echo "==> Compiling sqlite3.c (arm64-v8a)..."
  "$CC" -std=c99 -O2 -fPIC -w \
    "${SQLITE_DEFINES[@]}" \
    -I"$BSQL_SRC/deps/sqlite3" \
    -c "$BSQL_SRC/deps/sqlite3/sqlite3.c" \
    -o "$BUILD_OBJ_DIR/sqlite3.o"

  echo "==> Compiling better_sqlite3.cpp (arm64-v8a, Node 18 ABI)..."
  "$CXX" -std=c++17 -O2 -fPIC -fexceptions \
    -DBUILDING_NODE_EXTENSION \
    -DNODE_GYP_MODULE_NAME=better_sqlite3 \
    -DUSING_UV_SHARED=1 \
    -DUSING_V8_SHARED=1 \
    -DV8_DEPRECATION_WARNINGS=1 \
    -D_LARGEFILE_SOURCE \
    -D_FILE_OFFSET_BITS=64 \
    -DSQLITE_ENABLE_COLUMN_METADATA \
    -I"$BSQL_SRC/deps/sqlite3" \
    -I"$BSQL_SRC/src" \
    -I"$NODE_DIR/include/node" \
    -c "$BSQL_SRC/src/better_sqlite3.cpp" \
    -o "$BUILD_OBJ_DIR/better_sqlite3.o"

  echo "==> Linking libbetter_sqlite3.so..."
  "$CXX" -shared -O2 \
    -Wl,-soname,libbetter_sqlite3.so \
    -Wl,-z,max-page-size=16384 \
    "$BUILD_OBJ_DIR/better_sqlite3.o" \
    "$BUILD_OBJ_DIR/sqlite3.o" \
    -L"$NODE_DIR/bin/arm64-v8a" -lnode \
    -ldl -lm -llog \
    -o "$OUT_SO"

  echo "==> Verifying libbetter_sqlite3.so..."
  "$READELF" -d "$OUT_SO" | grep -E "NEEDED|SONAME"
  "$READELF" --dyn-syms "$OUT_SO" | grep -E "node_register_module|napi_register" | head -n 5
  ls -lh "$OUT_SO"
fi

echo "==> Native libraries ready in $JNILIBS_DIR"
