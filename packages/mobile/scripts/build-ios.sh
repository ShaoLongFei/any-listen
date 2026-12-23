#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MOBILE_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

echo "==> 1. Syncing & verifying shared engine assets..."
node "$SCRIPT_DIR/sync-engine-assets.mjs"

echo "==> 2. Building Flutter iOS Release (no-codesign for verification/CI)..."
(
  cd "$MOBILE_DIR"
  flutter pub get
  flutter build ios --release --no-codesign
)
echo "==> Flutter iOS build ready under packages/mobile/build/ios/iphoneos/Runner.app"
