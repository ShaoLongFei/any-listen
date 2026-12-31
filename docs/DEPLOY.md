# Koda Web Deployment & Operations

## Production Topology (Example)

- **Application Host**: `<app-host>` (e.g., private Linux host / LXC container)
  - Systemd service: `any-listen-web.service` (`User=anylisten-svc`)
  - Live build directory: `/opt/any-listen/build`
  - Persistent data directory: `/opt/any-listen-data` (`DATA_PATH`)
  - Listening address: `0.0.0.0:9500`
  - Authentication: Passwordless per-device pairing (no `LOGIN_PWD` required)
- **Edge Reverse Proxy**: `<edge-host>`
  - Reverse proxy (e.g., Caddy / Nginx) forwards `https://music.example.com` -> `http://<app-host>:9500`

## Deploying a Release

1. Verify locally before pushing:
   ```bash
   pnpm test
   pnpm check:types
   pnpm build:all
   pnpm test:canary
   ```
2. Push `main` to `origin` and obtain the full 40-character commit SHA:
   ```bash
   git push origin main
   SHA=$(git rev-parse HEAD)
   ```
3. Run the atomic deployment script on `<app-host>` as `root`:
   ```bash
   ssh root@<app-host> "bash /opt/any-listen/packages/shared/scripts/deploy-web-release.sh $SHA"
   ```
   Or stream the local script directly:
   ```bash
   ssh root@<app-host> 'tmp=$(mktemp); trap "rm -f \"$tmp\"" EXIT; cat > "$tmp"; bash "$tmp" '"$SHA" < packages/shared/scripts/deploy-web-release.sh
   ```

## What `deploy-web-release.sh` Guarantees

- Fetches `origin/main` and verifies the exact 40-char SHA.
- Builds in an isolated scratch workspace as unprivileged `nobody`, reusing `/var/tmp/any-listen-pnpm-store` for fast dependency installation.
- Runs `pnpm build:web`, `web-output.test.mjs`, `journal.test.mjs`, and `run-web-canary.sh` before touching the live service.
- Performs an offline checksummed snapshot of `/opt/any-listen-data` + `/opt/any-listen/build` into `/opt/.any-listen-release-<sha>.*`, swaps atomically, verifies HTTP `/healthz` + API smoke checks, and rolls back automatically on any activation failure.
- Retains the newest 5 recovery snapshots (`KEEP_RELEASES=5`).

## Health Checks & Logs

```bash
ssh root@<app-host> 'systemctl status any-listen-web.service --no-pager'
ssh root@<app-host> 'cat /opt/any-listen/build/.release-commit'
ssh root@<app-host> 'curl -sS http://127.0.0.1:9500/healthz'
ssh root@<app-host> 'journalctl -u any-listen-web.service -n 80 --no-pager'
```
