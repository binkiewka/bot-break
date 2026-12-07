# Deployment and operations

BOT BREAK is a single non-root Node.js container serving `/display`, `/controller`, `/r/:code`, `/health` and `/ws`. Rooms are in memory: restarting the process resets them. There is no database or migration step.

## Guided installer

For a new Linux installation, use [the GitHub-hosted installer](../docs/INSTALLER.md). It manages its own standalone container, preserves a rollback, and defaults to loopback. Existing manually deployed/Compose instances should keep their current workflow; automatic adoption is intentionally refused.

## Standalone Docker

From the repository root:

```sh
docker build -f deploy/Dockerfile -t bot-break:local .
docker run -d --name bot-break --restart unless-stopped \
  -p 127.0.0.1:8788:8080 bot-break:local
curl -fsS http://127.0.0.1:8788/health
docker inspect --format '{{.State.Health.Status}}' bot-break
docker logs --tail 80 bot-break
```

This loopback binding requires a reverse proxy on the same host. When the proxy is on another host, deliberately select the appropriate interface/firewall rules instead of assuming loopback is reachable remotely. Add a trusted HTTPS reverse proxy that supports WebSocket upgrades; phone motion sensors need trusted HTTPS.

## Compose examples

[compose.yaml](compose.yaml) and [Caddyfile.example](Caddyfile.example) are **examples**, not instructions to replace an existing installation. Inspect container labels first: an existing standalone container is not automatically managed by this Compose project.

```sh
cp deploy/.env.example deploy/.env
# Edit deploy/.env locally; never commit real credentials.
cd deploy
docker compose --env-file .env up -d --build bot-break
```

The default service expects an existing external Docker proxy network (`CADDY_PROXY_NETWORK`, default `caddy_net`) and publishes no host port. The proxy joins that network and uses `bot-break:8080`.

The alternative `bot-break-loopback` service is enabled with `--profile loopback`. Select **only that service** when using the alternative: `docker compose --profile loopback --env-file .env up -d --build bot-break-loopback`. Its host loopback port is `PORT` (8080 by default). Do not start both alternatives unintentionally.

## Environment

| Variable | Purpose |
| --- | --- |
| `HOST` | Bind address; `0.0.0.0` inside the container. |
| `PORT` | Container HTTP/WebSocket port, 8080 by default. |
| `NODE_ENV` | `production` for deployed builds. |
| `BOT_BREAK_DOMAIN` | Operator placeholder used in reverse-proxy examples, not an application authentication setting. |
| `CADDY_PROXY_NETWORK` | Existing external network used by the Compose example. |
| `MAX_ROOMS` | Maximum concurrent active rooms (`64` default; e.g. `16`–`32` for a public demo). Returns `503 SERVER_FULL` when full. |
| `MAX_WS_CLIENTS` | Maximum concurrent WebSocket connections (`256` default; e.g. `64`–`128` for a public demo). Returns `503` on upgrade when full. |
| `MAX_WS_PER_IP` | Maximum concurrent WebSockets per client IP (`16` default; e.g. `12` allows one shared display + 6 phones behind one household NAT). |
| `MAX_ROOM_CREATES_PER_MIN` | Per-IP `POST /api/rooms` limit per minute (`10` default; returns `429 RATE_LIMITED` + `Retry-After`). |
| `MAX_SUMMARY_REQUESTS_PER_MIN` | Per-IP `GET /api/rooms/:code/summary` limit per minute (`60` default). |
| `MAX_WS_UPGRADES_PER_MIN` | Per-IP `/ws` upgrade attempts per minute (default `max(60, MAX_WS_PER_IP * 6)`). |
| `IDLE_ROOM_TTL_MS` | Idle timeout for rooms with open tabs in warm-up/results (`900000` / 15 min default; active playing matches are never evicted). |
| `EMPTY_ROOM_TTL_MS` | Faster timeout for rooms with zero connected sockets (`300000` / 5 min default). |
| `TRUST_PROXY_HOPS` | Number of trusted reverse-proxy hops for `X-Forwarded-For` (`1` default; set `0` if exposed directly, or `2` behind Cloudflare + Caddy if Caddy appends without stripping). |
| `TRUST_CF_CONNECTING_IP` | Set `true` only when the origin is locked behind Cloudflare and you want rate limits keyed on `CF-Connecting-IP` (`false` default). |
| `TURN_URL`, `TURN_USERNAME`, `TURN_CREDENTIAL` | Optional voice-chat TURN configuration. |
| `VOICE_ICE_SERVERS_JSON` | Optional voice ICE-server override array. |

TURN credentials supplied to clients are visible to those clients; prefer appropriately scoped, short-lived credentials for a public service. Do not put private long-lived secrets in screenshots, issues or Git history.

## Release and cache checklist

1. Build and run unit, type, simulation and isolated browser checks from the README.
2. Bump the application version in all workspace/root manifests and `shared/src/release.ts` when releasing.
3. Bump `ASSET_CACHE_VERSION` in `shared/src/release.ts`, plus CSS/favicon/HTML meta literals. `server/tests/cache-version.test.ts` enforces alignment. Vite JS/CSS filenames are content-hashed.
4. Retain the exact previous image and actual container configuration before replacing a live instance. Preserve its network, bindings, environment and mounts; do not switch deployment methods implicitly.
5. Warm an isolated browser cache on the old release, then deploy at an announced restart window. Do not use a personal browser profile.
6. Check container health/logs, local and public `/health`, HTML/bundle bytes and a real join/play/reconnect/results flow through the public HTTPS proxy.
7. Reuse the old browser cache to confirm current artwork/metadata URLs and hashed bundles load. Existing tabs should need one normal reload, not storage clearing.

HTML and health responses use `no-store`; hashed bundles use immutable caching. Artwork is release-keyed and the origin requests revalidation. A CDN may apply its own artwork TTL; verify versioned public URLs/bytes rather than silently changing edge policy to match an expected header.

The release check helpers in `scripts/` support operator-supplied URLs/output paths and an isolated browser profile. `verify-release-assets.mjs` currently checks origin headers at loopback port **8788**; adapt that operator check if your installation differs. Their public checks create disposable rooms: use only on a deployment you own and are authorized to test. They are not run in CI.

## Rollback

Inspect current names/image IDs, stop the candidate, preserve it under a distinct name and restore the retained preceding image/container using its original configuration. Restore the expected local image tag if your deployment uses one. Verify health and browser delivery again. Rollback also resets rooms. Do not delete volumes or prune images as part of a routine deployment.

Operator-specific inspection receipts, backups and previous deployment reports are intentionally Git-ignored under `artifacts/`; they are not required for self-hosting this repository.
