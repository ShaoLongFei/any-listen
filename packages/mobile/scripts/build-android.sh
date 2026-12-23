#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MOBILE_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
ROOT_DIR="$(cd "$MOBILE_DIR/../.." && pwd)"

VERSION="${RELEASE_VERSION:-$(awk '/^version:/{split($2,a,"+"); print a[1]}' "$MOBILE_DIR/pubspec.yaml")}"

echo "==> 1. Syncing & verifying shared engine assets..."
node "$SCRIPT_DIR/sync-engine-assets.mjs"

echo "==> 2. Building Flutter Android Release APK (arm64-v8a, v${VERSION})..."
(
  cd "$MOBILE_DIR"
  flutter pub get
  flutter build apk --release --target-platform android-arm64
)

mkdir -p "$ROOT_DIR/build"
OUT_APK="$ROOT_DIR/build/any-listen-v${VERSION}-android-arm64.apk"
cp -f "$MOBILE_DIR/build/app/outputs/flutter-apk/app-release.apk" "$OUT_APK"
echo "==> Flutter Android ARM64 APK ready: $OUT_APK"
ls -lh "$OUT_APK"
