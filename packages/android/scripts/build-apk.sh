#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ANDROID_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
ROOT_DIR="$(cd "$ANDROID_DIR/../.." && pwd)"
ASSETS_DIR="$ANDROID_DIR/app/src/main/assets"
SDK_ROOT="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Library/Android/sdk}}"

# 1. Prepare native ARM64 libraries (libnode.so + libbetter_sqlite3.so)
bash "$SCRIPT_DIR/prepare-native.sh"

# 2. Build Node 18 compatible web-server + frontend bundle
echo "==> Building Node 18 compatible server + web UI..."
(
  cd "$ROOT_DIR"
  ANY_LISTEN_ANDROID=1 SKIP_LIB_COPY=1 pnpm build:web
)

# 3. Package build/ into assets/nodejs-project.zip + version hash
mkdir -p "$ASSETS_DIR"
rm -f "$ASSETS_DIR/nodejs-project.zip" "$ASSETS_DIR/nodejs-project.version"
echo "==> Packing nodejs-project.zip into Android assets..."
(
  cd "$ROOT_DIR/build"
  zip -q -r "$ASSETS_DIR/nodejs-project.zip" index.cjs server public
)
shasum -a 256 "$ASSETS_DIR/nodejs-project.zip" | awk '{print $1}' > "$ASSETS_DIR/nodejs-project.version"
ls -lh "$ASSETS_DIR/nodejs-project.zip"

# 4. Ensure local.properties points to local Android SDK
printf 'sdk.dir=%s\n' "$SDK_ROOT" > "$ANDROID_DIR/local.properties"

# 5. Build signed release APK (arm64-v8a)
echo "==> Running Gradle assembleRelease..."
(
  cd "$ANDROID_DIR"
  ./gradlew assembleRelease --no-daemon
)

OUT_APK="$ROOT_DIR/build/any-listen-0.11.0-beta.1-android-arm64.apk"
cp -f "$ANDROID_DIR/app/build/outputs/apk/release/app-release.apk" "$OUT_APK"
echo "==> Android ARM64 APK ready: $OUT_APK"
ls -lh "$OUT_APK"
