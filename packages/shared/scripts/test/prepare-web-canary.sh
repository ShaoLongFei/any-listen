#!/usr/bin/env bash
# Source-only packaging and isolated Linux build. No SSH shell or service changes.
set -euo pipefail
umask 077
case ${1:-} in
pack)
  # Usage: pack <reviewed immutable git commit> <new archive.tar>
  ref=$(git rev-parse --verify "${2:?}^{commit}"); out=${3:?}; test ! -e "$out"
  # .env build selectors are regenerated from audited constants, never copied.
  (set -o noclobber; git archive "$ref" -- package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.json packages ':!**/.env*' > "$out")
  python3 - "$out" <<'PY'
import re,sys,tarfile
with tarfile.open(sys.argv[1]) as t:
 for i in t:
  p=i.name
  if not(i.isfile() or i.isdir()) or p.startswith('/') or '..' in p.split('/') or re.search(r'(^|/)(\.env|\.git|\.npmrc|node_modules|id_rsa|id_ed25519)(/|\.|$)|\.(pem|key|p12|sqlite3?|db)$',p,re.I): raise SystemExit('Forbidden source path: '+p)
PY
  shasum -a 256 "$out";;
build)
  # Run inside verified remote tmux as unprivileged user. Batch must be new, with only input archive/tools.
  run=$(realpath -e "${2:?}"); expected=${3:?}; [[ $run =~ ^/srv/any-listen-canary/[a-zA-Z0-9._-]+$ && $(id -u) != 0 && $expected =~ ^[0-9a-f]{64}$ ]]; cd "$run"
  printf '%s  source.tar\n' "$expected" | sha256sum -c -
  mkdir src home tmp store data logs; tar --no-same-owner -xf source.tar -C src
  cd src
  # These unchanged modules may be restored from a verified private baseline by the snapshot packer.
  # Fail before installing dependencies rather than reporting an opaque bundler error minutes later.
  for required in packages/shared/nodejs/sign.ts packages/shared/common/constants.ts; do
    test -s "$required" || { printf 'Incomplete canary source: %s\n' "$required" >&2; exit 1; }
  done
  for p in desktop view-main view-lyric; do printf "VITE_IS_DESKTOP = true\nVITE_IS_WEB = ''\n" > "packages/$p/.env.desktop"; done
  for p in web-server view-main view-lyric; do printf "VITE_IS_DESKTOP = ''\nVITE_IS_WEB = true\n" > "packages/$p/.env.web"; done
  export HOME="$run/home" TMPDIR="$run/tmp" COREPACK_HOME="$run/home/corepack" COREPACK_ENABLE_DOWNLOAD_PROMPT=0
  mkdir "$run/home/bin"; corepack enable --install-directory "$run/home/bin" pnpm; export PATH="$run/home/bin:/usr/bin:/bin"
  [[ $(pnpm --version) == 10.34.9 ]]; pnpm install --frozen-lockfile --store-dir "$run/store"; pnpm build:web
  for p in index.cjs public/index.html public/lyric/index.html; do test -s "build/$p"; done;;
*) echo 'usage: prepare-web-canary.sh pack COMMIT NEW_ARCHIVE | build ISOLATED_RUN SHA256' >&2; exit 2;;
esac
