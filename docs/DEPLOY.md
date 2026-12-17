# Any Listen Web Deployment & Operations

## Production Topology

- **Application Host**: `lxc-dev` (`192.168.5.102`)
  - Systemd service: `any-listen-web.service` (`User=anylisten-svc`)
  - Live build directory: `/opt/any-listen/build`
  - Persistent data directory: `/opt/any-listen-data` (`DATA_PATH`)
  - Listening address: `0.0.0.0:9500`
  - Authentication: Passwordless per-device pairing (no `LOGIN_PWD` required)
- **Edge Proxy & Dashboard**: `lxc-network` (`192.168.5.103`)
  - Caddy proxies `https://any-listen.shaolongfei.com` -> `http://192.168.5.102:9500`
  - Homepage entry configured in `/opt/homepage/config/services.yaml` under `个人音乐服务`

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
3. Run the atomic deployment script on `lxc-dev` as `root`:
   ```bash
   ssh root@lxc-dev "bash /opt/any-listen/packages/shared/scripts/deploy-web-release.sh $SHA"
   ```
   Or stream the local script directly:
   ```bash
   ssh root@lxc-dev 'tmp=$(mktemp); trap "rm -f \"$tmp\"" EXIT; cat > "$tmp"; bash "$tmp" '"$SHA" < packages/shared/scripts/deploy-web-release.sh
   ```

## What `deploy-web-release.sh` Guarantees

- Fetches `origin/main` and verifies the exact 40-char SHA.
- Builds in an isolated scratch workspace as unprivileged `nobody`, reusing `/var/tmp/any-listen-pnpm-store` for fast dependency installation.
- Runs `pnpm build:web`, `web-output.test.mjs`, `journal.test.mjs`, and `run-web-canary.sh` before touching the live service.
- Performs an offline checksummed snapshot of `/opt/any-listen-data` + `/opt/any-listen/build` into `/opt/.any-listen-release-<sha>.*`, swaps atomically, verifies HTTP health, and rolls back automatically on any activation failure.
- Retains the newest 5 recovery snapshots (`KEEP_RELEASES=5`).

## Health Checks & Logs

```bash
ssh root@lxc-dev 'systemctl status any-listen-web.service --no-pager'
ssh root@lxc-dev 'cat /opt/any-listen/build/.release-commit'
ssh root@lxc-dev 'journalctl -u any-listen-web.service -n 80 --no-pager'
```
