#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MOBILE_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
ROOT_DIR="$(cd "$MOBILE_DIR/../.." && pwd)"

VERSION="${RELEASE_VERSION:-$(awk '/^version:/{split($2,a,"+"); print a[1]}' "$MOBILE_DIR/pubspec.yaml")}"
BUILD_CODE="$(awk '/^version:/{split($2,a,"+"); print (length(a) > 1 ? a[2] : "1")}' "$MOBILE_DIR/pubspec.yaml")"
GIT_SHORT="$(git -C "$ROOT_DIR" rev-parse --short HEAD 2>/dev/null || echo "unknown")"
if [[ -n "$(git -C "$ROOT_DIR" status --porcelain 2>/dev/null)" ]]; then
  GIT_SHA="${GIT_SHORT}-dirty"
else
  GIT_SHA="${GIT_SHORT}"
fi
BUILD_TIME="$(date -u +"%Y-%m-%dT%H:%M:%SZ")"

echo "==> 1. Syncing & verifying shared engine assets..."
node "$SCRIPT_DIR/sync-engine-assets.mjs"

echo "==> 2. Building Flutter iOS Release (v${VERSION}+${BUILD_CODE} @ ${GIT_SHA}, no-codesign for verification/CI)..."
(
  cd "$MOBILE_DIR"
  flutter pub get
  flutter build ios --release --no-codesign \
    --build-name="${VERSION}" \
    --build-number="${BUILD_CODE}" \
    --dart-define="APP_VERSION=${VERSION}" \
    --dart-define="APP_BUILD_CODE=${BUILD_CODE}" \
    --dart-define="GIT_COMMIT=${GIT_SHA}" \
    --dart-define="BUILD_TIME=${BUILD_TIME}"
)
echo "==> Flutter iOS build ready under packages/mobile/build/ios/iphoneos/Runner.app"
