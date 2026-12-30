#!/usr/bin/env bash
# lxc-dev, Linux/systemd. Run as root: bash deploy-web-release.sh <full pushed main SHA>
# The existing origin must be readable. No checkout reset, global install, unit edit,
# or pruning. Retain the printed private recovery directory until manually reviewed.
set -euo pipefail
umask 077

SERVICE_BASE_URL=${SERVICE_BASE_URL:-http://127.0.0.1:9500}
HEALTH_RETRIES=${HEALTH_RETRIES:-30}
HEALTH_INTERVAL_SEC=${HEALTH_INTERVAL_SEC:-1}
HEALTH_TIMEOUT_SEC=${HEALTH_TIMEOUT_SEC:-3}
REQUIRE_HEALTHZ=${REQUIRE_HEALTHZ:-1}

die() { printf 'deploy: %s\n' "$*" >&2; exit 1; }
prop() { systemctl show "$unit" -p "$1" --value; }
stop() { systemctl stop "$unit" && [[ $(prop ActiveState) =~ ^(inactive|failed)$ && $(prop MainPID) == 0 ]]; }
start() { systemctl start "$unit"; }

write_snapshot_manifest() {
  local manifest_path=$1 status=$2 prev_sha=$3 cand_sha=$4
  local tmp_manifest="${manifest_path}.tmp.$$"
  python3 - "$tmp_manifest" "$status" "$prev_sha" "$cand_sha" "$unit" "$live" "$data" "$batch" <<'PY'
import datetime, json, sys
tmp_path, status, prev_sha, cand_sha, unit, live, data, batch = sys.argv[1:9]
payload = {
    "status": status,
    "previous_commit": prev_sha,
    "candidate_commit": cand_sha,
    "unit": unit,
    "live_dir": live,
    "data_dir": data,
    "snapshot_dir": batch,
    "updated_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
}
with open(tmp_path, "w", encoding="utf-8") as fh:
    json.dump(payload, fh, indent=2)
    fh.write("\n")
PY
  mv -T -- "$tmp_manifest" "$manifest_path"
}

http_probe() {
  local url=$1 body_file=$2 header_file=${3:-/dev/null} status
  status=$(curl --noproxy '*' -sS \
    --connect-timeout "$HEALTH_TIMEOUT_SEC" \
    --max-time "$HEALTH_TIMEOUT_SEC" \
    -D "$header_file" \
    -o "$body_file" \
    -w '%{http_code}' \
    "$url" 2>/dev/null) || status=000
  printf '%s' "$status"
}

probe_healthz() {
  local base_url=${1:-$SERVICE_BASE_URL}
  local body_file status
  body_file=$(mktemp)
  status=$(http_probe "${base_url%/}/healthz" "$body_file")
  if [[ $status != 200 ]]; then
    rm -f -- "$body_file"
    return 1
  fi
  if ! python3 - "$body_file" <<'PY'
import json, sys
with open(sys.argv[1], "r", encoding="utf-8") as fh:
    data = json.load(fh)
if not isinstance(data, dict) or data.get("status") != "ok":
    sys.exit(1)
PY
  then
    rm -f -- "$body_file"
    return 1
  fi
  rm -f -- "$body_file"
  return 0
}

probe_api_and_audio_smoke() {
  local base_url=${1:-$SERVICE_BASE_URL}
  local check_security_headers=${2:-1}
  local body_file header_file status
  body_file=$(mktemp)
  header_file=$(mktemp)

  # 1. Root page must return HTTP 200 (and security headers on hardened releases)
  status=$(http_probe "${base_url%/}/" "$body_file" "$header_file")
  if [[ $status != 200 ]]; then
    rm -f -- "$body_file" "$header_file"
    return 1
  fi
  if [[ $check_security_headers == 1 ]]; then
    if ! grep -qi '^x-content-type-options:[[:space:]]*nosniff' "$header_file" ||
       ! grep -qi '^content-security-policy:' "$header_file"; then
      rm -f -- "$body_file" "$header_file"
      return 1
    fi
  fi

  # 2. Core IPC API handshake probe (read-only)
  status=$(http_probe "${base_url%/}/api/ipc/hello" "$body_file")
  if [[ $status != 200 ]] || ! grep -Fq 'Hello~::^-^::~v1~' "$body_file"; then
    rm -f -- "$body_file" "$header_file"
    return 1
  fi
  status=$(http_probe "${base_url%/}/api/ipc/id" "$body_file")
  if [[ $status != 200 ]] || ! grep -Fq 'OjppZDo6-' "$body_file"; then
    rm -f -- "$body_file" "$header_file"
    return 1
  fi

  # 3. Audio proxy router smoke probe (missing static track -> 404, never 500)
  status=$(http_probe "${base_url%/}/api/p_static/__deploy_smoke_missing__.mp3" "$body_file")
  if [[ $status != 404 ]]; then
    rm -f -- "$body_file" "$header_file"
    return 1
  fi

  # 4. Audio URL proxy SSRF / auth guard probe (loopback target must be blocked with 403)
  status=$(http_probe "${base_url%/}/api/p_url/http%3A%2F%2F127.0.0.1%3A9500%2F" "$body_file")
  if [[ $status != 403 ]]; then
    rm -f -- "$body_file" "$header_file"
    return 1
  fi

  rm -f -- "$body_file" "$header_file"
  return 0
}

probe_service_process_and_static() {
  local pid
  pid=$(prop MainPID)
  [[ $pid =~ ^[1-9][0-9]*$ && $(readlink "/proc/$pid/cwd") == "$live" ]] &&
    systemctl is-active --quiet "$unit" &&
    [[ $(http_probe "${SERVICE_BASE_URL%/}/" /dev/null) == 200 ]] &&
    curl --noproxy '*' -fsS --connect-timeout "$HEALTH_TIMEOUT_SEC" --max-time "$HEALTH_TIMEOUT_SEC" "${SERVICE_BASE_URL%/}/index.html" 2>/dev/null | cmp -s - "$live/public/index.html" &&
    curl --noproxy '*' -fsS --connect-timeout "$HEALTH_TIMEOUT_SEC" --max-time "$HEALTH_TIMEOUT_SEC" "${SERVICE_BASE_URL%/}/lyric/index.html" 2>/dev/null | cmp -s - "$live/public/lyric/index.html" &&
    [[ $(http_probe "${SERVICE_BASE_URL%/}/api/ipc/hello" /dev/null) == 200 ]]
}

healthy() {
  local i
  for ((i=0; i<HEALTH_RETRIES; ++i)); do
    if probe_service_process_and_static; then
      return 0
    fi
    sleep "$HEALTH_INTERVAL_SEC"
  done
  return 1
}

verify_candidate_release() {
  local i last_err='process/static probe failed'
  for ((i=0; i<HEALTH_RETRIES; ++i)); do
    if ! probe_service_process_and_static; then
      last_err='process/static/HTTP-200 probe failed'
    elif [[ $REQUIRE_HEALTHZ == 1 ]] && ! probe_healthz "$SERVICE_BASE_URL"; then
      last_err='/healthz probe failed (expected HTTP 200 with status=ok)'
    elif ! probe_api_and_audio_smoke "$SERVICE_BASE_URL" 1; then
      last_err='API/audio/security-header smoke probe failed'
    else
      return 0
    fi
    sleep "$HEALTH_INTERVAL_SEC"
  done
  printf 'deploy: post-restart verification failed after %d attempts (%s)\n' "$HEALTH_RETRIES" "$last_err" >&2
  return 1
}

# All moves are between verified paths on one filesystem. Rollback retains the
# failed binary and post-upgrade data; never start old code on migrated state.
rollback() {
  local rc=$?
  trap - EXIT; trap '' HUP INT TERM
  printf 'Deployment verification failed or interrupted; rolling back from %s\n' "$batch" >&2
  if [[ -d $batch/previous ]]; then
    stop || die 'cannot confirm stop during rollback; recovery files retained'
    if [[ -d $live ]]; then
      mv -T -- "$live" "$batch/failed-build"
    fi
    if [[ $may_have_run == yes ]]; then
      mv -T -- "$data" "$batch/failed-data"
      mv -T -- "$batch/data" "$data"
      if [[ -d $batch/failed-data/$audio_cache_rel && ! -e $data/$audio_cache_rel ]]; then
        mkdir -p "$data/$(dirname "$audio_cache_rel")"
        mv -T -- "$batch/failed-data/$audio_cache_rel" "$data/$audio_cache_rel"
      fi
    fi
    mv -T -- "$batch/previous" "$live"
  fi
  if ! start || ! healthy; then
    write_snapshot_manifest "$batch/snapshot-manifest.json" 'rollback_failed' "$previous_sha" "$sha" || true
    die "rollback health failed; inspect $batch"
  fi
  write_snapshot_manifest "$batch/snapshot-manifest.json" 'rolled_back' "$previous_sha" "$sha" || true
  printf 'Automatic rollback completed; previous release is healthy again.\n' >&2
  exit "$rc"
}

activate() {
  local may_have_run=no
  # A cold checksum pass repairs live-copy races, including SQLite WAL. No
  # candidate has access to the production database before this snapshot.
  trap rollback EXIT; trap 'exit 130' INT; trap 'exit 143' TERM HUP
  stop || die 'could not confirm service stopped'
  rsync -aHAX --numeric-ids --delete --checksum --exclude="/$audio_cache_rel/" -- "$data/" "$batch/data/"
  write_snapshot_manifest "$batch/snapshot-manifest.json" 'activating' "$previous_sha" "$sha"
  mv -T -- "$live" "$batch/previous"
  mv -T -- "$batch/candidate" "$live"
  may_have_run=yes
  if ! start || ! verify_candidate_release; then die 'activation verification failed'; fi
  write_snapshot_manifest "$batch/snapshot-manifest.json" 'active' "$previous_sha" "$sha"
  trap - EXIT HUP INT TERM
}

main() {
  [[ $# == 1 && $1 =~ ^[0-9a-f]{40}$ ]] || die 'usage: deploy-web-release.sh <40-character pushed main SHA>'
  local sha=$1 repo=/opt/any-listen unit=any-listen-web.service live=/opt/any-listen/build data=/opt/any-listen-data
  local audio_cache_rel=cache/proxy previous_sha=unknown
  local batch work store=/var/tmp/any-listen-pnpm-store builder=${BUILD_USER:-nobody} pid svc x sub rc mode keep_releases=${KEEP_RELEASES:-5}
  export PATH=/usr/sbin:/usr/bin:/sbin:/bin
  [[ $EUID == 0 && $(uname -s) == Linux ]] || die 'requires root on Linux'
  [[ $HEALTH_RETRIES =~ ^[1-9][0-9]*$ ]] || die "invalid HEALTH_RETRIES: $HEALTH_RETRIES"
  [[ $HEALTH_INTERVAL_SEC =~ ^[0-9]+$ ]] || die "invalid HEALTH_INTERVAL_SEC: $HEALTH_INTERVAL_SEC"
  [[ $HEALTH_TIMEOUT_SEC =~ ^[1-9][0-9]*$ ]] || die "invalid HEALTH_TIMEOUT_SEC: $HEALTH_TIMEOUT_SEC"
  for x in git corepack node runuser flock rsync curl cmp grep systemctl realpath findmnt python3 tar; do command -v "$x" >/dev/null || die "missing $x"; done
  for x in /opt "$repo" "$live" "$data"; do
    [[ -d $x && $(realpath -e -- "$x") == "$x" ]] || die "expected canonical directory $x"
  done
  # Directory renames cannot safely target a mountpoint (or move a nested mount).
  while IFS= read -r x; do
    case $x in "$live"|"$live/"*|"$data"|"$data/"*) die "unsupported mount under $live or $data";; esac
  done < <(findmnt --list --noheadings --output TARGET)
  for x in /opt "$repo"; do
    mode=$(stat -c %a "$x")
    [[ $(stat -c %u "$x") == 0 && $((8#$mode & 0022)) == 0 ]] || die "unsafe ownership or permissions: $x"
  done
  [[ $(stat -c %d "$live") == "$(stat -c %d /opt)" && $(stat -c %d "$data") == "$(stat -c %d /opt)" ]] || die 'build, data and /opt must share a filesystem'
  exec 9</opt; flock -n 9 || die 'another deployment holds the /opt lock'
  svc=$(prop User); pid=$(prop MainPID)
  [[ -n $svc && $(id -u "$svc") != 0 && $(id -u "$builder") != 0 && $(id -u "$builder") != "$(id -u "$svc")" ]] || die 'require distinct unprivileged build and service identities'
  [[ $(prop WorkingDirectory) == "$live" && $(readlink "/proc/$pid/exe") == /usr/bin/node ]] || die 'unexpected unit working directory or Node runtime'
  python3 - "$pid" "$data" <<'PY'
import os, sys
# Never print the process environment. Examine only paths that affect rollback.
keys = (b'DATA_PATH', b'LOG_PATH', b'CONFIG_PATH')
env = dict(v.split(b'=', 1) for v in open('/proc/'+sys.argv[1]+'/environ','rb').read().split(b'\0') if v.split(b'=',1)[0] in keys)
data = sys.argv[2]
if os.fsdecode(env.get(b'DATA_PATH', b'')) != data: sys.exit('unexpected DATA_PATH')
for k in keys[1:]:
    if k in env and not os.path.realpath(os.fsdecode(env[k])).startswith(data+'/'): sys.exit('external config/log path requires manual review')
PY
  # External symlink targets would be absent from the offline snapshot.
  [[ -z $(find "$data" -type l -print -quit) ]] || die 'data contains symlinks; review external state before deployment'
  if [[ -f $live/.release-commit ]]; then
    previous_sha=$(tr -d '[:space:]' < "$live/.release-commit" || printf 'unknown')
  fi
  healthy || die 'existing release is not healthy'
  git -C "$repo" fetch --no-tags origin refs/heads/main
  [[ $(git -C "$repo" rev-parse 'FETCH_HEAD^{commit}') == "$sha" ]] || die 'requested SHA is not the fetched main tip'
  batch=$(mktemp -d "/opt/.any-listen-release-${sha:0:12}.XXXXXXXX")
  work=$(mktemp -d /var/tmp/any-listen-build.XXXXXXXX)
  [[ ! -L $store ]] || die "refusing symlink pnpm store path: $store"
  mkdir -p "$store"
  [[ ! -L $store && -d $store ]] || die "invalid pnpm store directory: $store"
  chown "$builder" "$work" "$store"
  chmod 700 "$work" "$store"
  printf 'Private build workspace: %s; backup/recovery: %s\n' "$work" "$batch"
  # Non-root builder owns only its scratch directory and persistent pnpm store. Retain $work on failure for inspection.
  git -C "$repo" archive "$sha" | runuser -u "$builder" -- tar -x -C "$work"
  # shellcheck disable=SC2016 # Expanded in the unprivileged child shell.
  runuser -u "$builder" -- env -i PATH=/usr/bin:/bin HOME="$work/.home" TMPDIR="$work/.tmp" COREPACK_ENABLE_DOWNLOAD_PROMPT=0 ELECTRON_SKIP_BINARY_DOWNLOAD=1 /bin/bash -euc '
    cd "$1"; mkdir -p "$HOME/bin" "$TMPDIR"; corepack enable --install-directory "$HOME/bin" pnpm
    export PATH="$HOME/bin:$PATH"
    expected=$(node -p "require(\"./package.json\").packageManager.split(\"+\")[0]")
    [[ pnpm@$(pnpm --version) == "$expected" ]]
    pnpm install --frozen-lockfile --store-dir "$2"
    pnpm build:web
    node --test packages/shared/scripts/test/web-output.test.mjs packages/shared/theme/journal.test.mjs
    bash packages/shared/scripts/test/run-web-canary.sh "$PWD/build"
  ' _ "$work" "$store" 9<&-
  mkdir "$batch/candidate" "$batch/data"
  for sub in index.cjs native public server; do cp -a --no-preserve=ownership -- "$work/build/$sub" "$batch/candidate/"; done
  [[ -z $(find "$batch/candidate" ! -type f ! -type d -print -quit) ]] || die 'unexpected symlink or special file in release'
  chmod -R u=rwX,go=rX "$batch/candidate"; chmod 755 "$batch/candidate"
  # If old release carries local mutable files, do not silently discard them.
  [[ -z $(find "$live" -mindepth 1 -maxdepth 1 ! -name index.cjs ! -name public ! -name server ! -name native ! -name .release-commit -print -quit) ]] || die 'unknown entries in live build; review before switching'
  printf '%s\n' "$sha" > "$batch/candidate/.release-commit"
  # Preseed while online for a shorter stop (exclude rebuildable audio cache).
  # A file vanishing now is harmless; the mandatory stopped checksum pass must succeed with no exceptions.
  rc=0; rsync -aHAX --numeric-ids --exclude="/$audio_cache_rel/" -- "$data/" "$batch/data/" || rc=$?
  [[ $rc == 0 || $rc == 24 ]] || die 'online data backup failed'
  if [[ $(prop MainPID) != "$pid" ]] || ! healthy; then die 'service changed while preparing the release'; fi
  activate
  printf 'Healthy release %s; previous build and offline data snapshot (excluding %s): %s\n' "$sha" "$audio_cache_rel" "$batch"
  if [[ $work == /var/tmp/any-listen-build.* && $(realpath -e -- "$work") == "$work" ]]; then rm -rf --one-file-system -- "$work"; fi
  # Retain the newest $keep_releases release recovery snapshots under /opt.
  if [[ $keep_releases =~ ^[1-9][0-9]*$ ]]; then
    mapfile -t old_releases < <(ls -1dt /opt/.any-listen-release-* 2>/dev/null | tail -n +"$((keep_releases + 1))")
    for x in "${old_releases[@]:-}"; do
      if [[ -n $x && $x == /opt/.any-listen-release-* && $x != "$batch" && -d $x && ! -L $x ]]; then
        rm -rf --one-file-system -- "$x"
      fi
    done
  fi
}

if [[ ${BASH_SOURCE[0]:-$0} == "$0" ]]; then main "$@"; fi
