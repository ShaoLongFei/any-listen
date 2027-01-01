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

echo "==> 1. Syncing & verifying shared engine assets and bundled changelog..."
node "$SCRIPT_DIR/sync-engine-assets.mjs"
node "$SCRIPT_DIR/publish-android-oss.mjs" --sync-changelog

echo "==> 2. Building Flutter Android Release APK (arm64-v8a, v${VERSION}+${BUILD_CODE} @ ${GIT_SHA})..."
(
  cd "$MOBILE_DIR"
  flutter pub get
  EXTRA_DEFINES=()
  if [[ -n "${APP_UPDATE_MANIFEST_URL:-}" ]]; then
    EXTRA_DEFINES+=(--dart-define="APP_UPDATE_MANIFEST_URL=${APP_UPDATE_MANIFEST_URL}")
  fi
  GIT_COMMIT="$GIT_SHA" BUILD_TIME="$BUILD_TIME" flutter build apk --release --target-platform android-arm64 \
    --build-name="${VERSION}" \
    --build-number="${BUILD_CODE}" \
    --dart-define="APP_VERSION=${VERSION}" \
    --dart-define="APP_BUILD_CODE=${BUILD_CODE}" \
    --dart-define="GIT_COMMIT=${GIT_SHA}" \
    --dart-define="BUILD_TIME=${BUILD_TIME}" \
    "${EXTRA_DEFINES[@]}"
)

mkdir -p "$ROOT_DIR/build"
OUT_APK="$ROOT_DIR/build/koda-v${VERSION}-android-arm64.apk"
cp -f "$MOBILE_DIR/build/app/outputs/flutter-apk/app-release.apk" "$OUT_APK"

SYMBOL_DIR="$ROOT_DIR/build/symbols/v${VERSION}+${BUILD_CODE}-${GIT_SHA}"
mkdir -p "$SYMBOL_DIR"
MAPPING_FILE="$MOBILE_DIR/build/app/outputs/mapping/release/mapping.txt"
NATIVE_SYMS_ZIP="$MOBILE_DIR/build/app/outputs/native-debug-symbols/release/native-debug-symbols.zip"
[[ -f "$MAPPING_FILE" ]] && cp -f "$MAPPING_FILE" "$SYMBOL_DIR/mapping.txt"
[[ -f "$NATIVE_SYMS_ZIP" ]] && cp -f "$NATIVE_SYMS_ZIP" "$SYMBOL_DIR/native-debug-symbols.zip"
APK_SHA256="$(shasum -a 256 "$OUT_APK" | awk '{print $1}')"
cat > "$SYMBOL_DIR/build-meta.json" <<EOF
{
  "versionName": "${VERSION}",
  "versionCode": ${BUILD_CODE},
  "gitCommit": "${GIT_SHA}",
  "buildTime": "${BUILD_TIME}",
  "apkFile": "$(basename "$OUT_APK")",
  "apkSha256": "${APK_SHA256}"
}
EOF

echo "==> Flutter Android ARM64 APK ready: $OUT_APK"
echo "==> Release symbols archived: $SYMBOL_DIR"
ls -lh "$OUT_APK" "$SYMBOL_DIR"
