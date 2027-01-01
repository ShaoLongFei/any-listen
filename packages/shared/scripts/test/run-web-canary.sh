#!/usr/bin/env bash
# Run a locally built Web release with a fresh library for an isolated smoke test.
set -euo pipefail
umask 077
build_dir=$(cd "${1:?usage: bash run-web-canary.sh BUILD_DIRECTORY [PORT]}" && pwd -P)
port=${2:-$(node -e 'const s=require("node:net").createServer(); s.listen(0,"127.0.0.1",()=>{console.log(s.address().port); s.close()})')}
[[ "$port" =~ ^[0-9]{1,5}$ ]] && (( 10#$port >= 1024 && 10#$port <= 65535 && 10#$port != 9500 )) || { echo 'Choose a non-production test port' >&2; exit 2; }
for file in index.cjs public/index.html public/lyric/index.html; do test -s "$build_dir/$file"; done
node --input-type=module -e 'import net from "node:net"; net.createServer().listen(Number(process.argv[1]), "127.0.0.1", function () { this.close() })' "$port"
run_dir=$(mktemp -d "${TMPDIR:-/tmp}/any-listen-canary.XXXXXXXX")
mkdir "$run_dir/data" "$run_dir/release"
cp -R "$build_dir/." "$run_dir/release/"
cd "$run_dir/release"
: > "$run_dir/server.log"
# The upstream launcher logs configuration at startup. Keep output private.
password=$(node -p 'require("node:crypto").randomBytes(24).toString("hex")')
env -i PATH="$PATH" HOME="$run_dir" NODE_ENV=production PORT="$port" BIND_IP=127.0.0.1 DATA_PATH="$run_dir/data" LOGIN_PWD="$password" node index.cjs >"$run_dir/server.log" 2>&1 &
pid=$!
stop() { kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; }
trap stop EXIT
trap 'exit 130' INT TERM
node --input-type=module - "$port" "$run_dir/server.log" <<'JS'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { setTimeout } from 'node:timers/promises'
const [, , port, log] = process.argv
const base = `http://127.0.0.1:${port}/`
const deadline = Date.now() + 60_000
while (!(await readFile(log, 'utf8')).includes('App initialized successfully')) {
  if (Date.now() >= deadline) throw new Error('Application did not initialize within 60 seconds')
  await setTimeout(150)
}
for (const path of ['', 'lyric/index.html']) {
  const url = new URL(path, base)
  const response = await fetch(url)
  assert.equal(response.status, 200)
  const scripts = [...(await response.text()).matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)]
  assert.ok(scripts.length >= 2)
  for (const [, src] of scripts) {
    const target = new URL(src, url)
    assert.equal(target.origin, url.origin)
    assert.equal((await fetch(target, { method: 'HEAD' })).status, 200)
  }
}
console.log('Main and lyric pages and referenced scripts returned HTTP 200')
const pairRes = await fetch(new URL('api/auth/session', base), {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ mode: 'pair', deviceId: 'dev_canary_device_1' }),
})
assert.equal(pairRes.status, 200)
const pairBody = await pairRes.json()
assert.equal(pairBody.ok, true)
const token = pairBody.token
assert.ok(typeof token === 'string' && token.length > 20)
const tokenRes = await fetch(new URL('api/auth/session', base), {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  },
  body: JSON.stringify({ mode: 'verify' }),
})
assert.equal(tokenRes.status, 200)
const tokenBody = await tokenRes.json()
assert.equal(tokenBody.ok, true)
console.log('Passwordless JSON /api/auth/session pairing and Bearer verification returned HTTP 200')
JS
if grep -Fq -- "$password" "$run_dir/server.log"; then
  echo 'Startup log contains the login credential' >&2
  exit 1
fi
if grep -Eq 'load extension error:|An uncaught error occurred!' "$run_dir/server.log"; then
  echo 'Startup log contains extension load or uncaught error:' >&2
  cat "$run_dir/server.log" >&2
  exit 1
fi
printf 'Isolated data and diagnostic files retained at %s\n' "$run_dir"
