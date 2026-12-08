# BOT BREAK

**One big screen. A phone in every hand. A shift full of trouble.**

A **2–6 player browser party shooter**: open the game on a TV or computer, scan the QR code on your phone, and point to play. Recall rogue delivery bots, hit pop-up targets, grab power-ups—and leave the cleaner alone.

**[Play live](https://botbreak.binkiewka.org/display)** · [Gameplay guide](docs/GAMEPLAY.md) · [Self-hosting](deploy/README.md) · [Architecture](ARCHITECTURE.md)

![BOT BREAK running in the Night Shift Depot arena: player scores, animated delivery bots and conveyor belts](docs/screenshots/depot.jpg)

## Screenshots

Actual browser captures from version **0.1.2**, not mockups. Click an image for the full-size capture.

| Cyber Neon Lab | Carnival Midway |
| :---: | :---: |
| [![Cyber Neon Lab gameplay with neon-lit conveyor tracks](docs/screenshots/neon.jpg)](docs/screenshots/neon.jpg) | [![Carnival Midway pop-up target gameplay](docs/screenshots/carnival.jpg)](docs/screenshots/carnival.jpg) |
| **Tactical Killhouse** | **End-of-shift report** |
| [![Tactical Killhouse gameplay with pop-up targets clearing the sandbag cover](docs/screenshots/tactical.jpg)](docs/screenshots/tactical.jpg) | [![End-of-shift results with player scores and match statistics](docs/screenshots/results.jpg)](docs/screenshots/results.jpg) |

<details>
<summary>Lobby and phone controller</summary>

![Warm-up lobby with arena selection and party setup](docs/screenshots/lobby.jpg)

<img src="docs/screenshots/controller.jpg" alt="Phone trackpad controller with relative aiming surface and TAG button" width="300" />

</details>

Capture provenance and refresh instructions: [docs/screenshots/README.md](docs/screenshots/README.md).

## What you get

- **12 arenas, two themes:** six conveyor-belt Depot arenas and six Pop-Up Range arenas.
- **No controller app to install:** phone motion aiming over HTTPS, touch trackpad fallback, or desktop mouse/keyboard controls.
- **Quick party rounds:** warm-up → 3-second countdown → 90-second, three-wave shift → results.
- **Six-shift tours:** play a theme's arenas back-to-back with cumulative scores.
- **Power-ups and surprises:** double points, Magnet Sweep, Time Freeze and Mystery Boxes.
- **Layered 3D-baked scenery:** Blender-rendered actors and arenas, Godot-baked effects, lightweight Canvas 2D runtime.
- **English and Polish**, reconnect/resume support, and optional room voice chat.
- **Solo practice** when you want a quick round without a party.

## Play

1. Open `/display` on the shared screen.
2. Scan its QR code or enter the room code on `/controller`.
3. Choose motion aiming or trackpad, calibrate if needed, and mark yourself ready.
4. Pick an arena and start the shift. Recall targets, avoid distractors and compete for the highest score.

Motion aiming needs **trusted HTTPS** and browser sensor permission. Plain HTTP supports the trackpad and mouse. Real phone calibration and TV performance depend on the device; see [testing limits](docs/HARDENING.md#remaining-qualification).

## One-line install and deploy (Linux)

With **Docker, Git and curl** already installed and local Docker access:

```sh
curl -fsSL https://raw.githubusercontent.com/binkiewka/bot-break/main/install.sh -o bot-break-install.sh && bash bot-break-install.sh install --yes
```

Open **http://127.0.0.1:8788/display** on that host. The default binding is loopback-only; it does **not** expose a public site. Use `--bind 0.0.0.0` deliberately for LAN access, or configure your existing HTTPS reverse proxy for phone motion.

The complete script is downloaded before execution. `main` is mutable: inspect/pin it if desired. It builds a tested application commit, preserves installer-managed settings and rollback containers, and checks readiness. It never installs Docker, calls `sudo`, rewrites proxy/firewall settings, or adopts an existing deployment. **[Installer options, updates and rollback](docs/INSTALLER.md)**.

## Run locally

Requirements: **Node.js 22 or 24+**, **pnpm 10.32.1**. Node 24 is used by the Docker image and CI configuration.

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm build
HOST=127.0.0.1 PORT=8788 pnpm --filter @bot-break/server start
```

Open **http://127.0.0.1:8788/display**. Click **Play with Mouse**, or append `?mouse=1&lang=en`. The phone page is `/controller` and invite links use `/r/<ROOM_CODE>`.

To reach the server from another device on your LAN, bind with `HOST=0.0.0.0` and use the computer's LAN address. Use trackpad mode on HTTP; use a trusted HTTPS reverse proxy for motion control.

For hot reload, build once, then run `pnpm dev` (Vite on port 5173; backend on port 8080). The [HTTPS helper](scripts/dev-https.sh) supports local Caddy or an **opt-in public Cloudflare tunnel** via `--tunnel`. The tunnel exposes your dev instance to the internet; do not use it with private data.

### Docker

```sh
docker build -f deploy/Dockerfile -t bot-break:local .
docker run --name bot-break --restart unless-stopped \
  -p 127.0.0.1:8788:8080 bot-break:local
```

The runtime is a single non-root, CPU-only container. It serves the web client, WebSocket game server and `/health`. Add a trusted HTTPS reverse proxy for phones; see [deployment and cache versioning](deploy/README.md).

### Live session caps & rate limits

The server includes built-in, env-configurable capacity and rate limits so a public demo or shared host cannot be exhausted by idle tabs or request floods. All limits work out of the box with sensible defaults and can be tuned via environment variables:

| Variable | Default | Purpose |
| --- | --- | --- |
| `MAX_ROOMS` | `64` | Maximum concurrent rooms (`503 SERVER_FULL` when full). |
| `MAX_WS_CLIENTS` | `256` | Maximum concurrent WebSocket connections (`503` on upgrade when full). |
| `MAX_WS_PER_IP` | `16` | Maximum concurrent WebSockets per client IP (`429` on upgrade; `12`–`16` comfortably covers a TV + 6 phones behind one NAT). |
| `MAX_ROOM_CREATES_PER_MIN` | `10` | Per-IP `POST /api/rooms` creations per minute (`429 RATE_LIMITED`). |
| `MAX_SUMMARY_REQUESTS_PER_MIN` | `60` | Per-IP `/api/rooms/:code/summary` lookups per minute. |
| `MAX_WS_UPGRADES_PER_MIN` | `max(60, MAX_WS_PER_IP * 6)` | Per-IP `/ws` upgrade attempts per minute. |
| `IDLE_ROOM_TTL_MS` | `900000` (15 min) | Idle timeout for warm-up/results rooms with open tabs (active playing matches are never evicted). |
| `EMPTY_ROOM_TTL_MS` | `300000` (5 min) | Faster cleanup for rooms with zero connected sockets. |
| `TRUST_PROXY_HOPS` | `1` | Trusted `X-Forwarded-For` reverse-proxy hops (`0` if direct; `2` if two proxies append without stripping). |
| `TRUST_CF_CONNECTING_IP` | `false` | Set `true` only when the origin is locked behind Cloudflare and rate limits should key on `CF-Connecting-IP`. |

Example tighter limits for a public demo container:

```sh
docker run -d --name bot-break --restart unless-stopped \
  -p 127.0.0.1:8788:8080 \
  -e MAX_ROOMS=24 \
  -e MAX_WS_CLIENTS=96 \
  -e MAX_WS_PER_IP=12 \
  -e MAX_ROOM_CREATES_PER_MIN=6 \
  -e IDLE_ROOM_TTL_MS=600000 \
  -e EMPTY_ROOM_TTL_MS=180000 \
  -e TRUST_CF_CONNECTING_IP=true \
  bot-break:local
```

When full, rate-limited, or closed for inactivity, the display page shows a localized status message with a **Try Again / Start New Room** button instead of failing silently. See [deploy/README.md](deploy/README.md) and [docs/HARDENING.md](docs/HARDENING.md) for full details.

## Checks

```sh
pnpm build
pnpm typecheck
pnpm test
node scripts/simulation-check.mjs
pnpm exec playwright install chromium
node scripts/browser-smoke.mjs
```

Current local verification: **69 tests**, **99,288 simulation snapshots** across all 12 arenas, and **11 browser checks**. Browser tests run an isolated loopback server, not the live game. On Linux CI, use `pnpm exec playwright install --with-deps chromium` to install browser system dependencies too.

CI is configured in [.github/workflows/ci.yml](.github/workflows/ci.yml); hosted results appear in the repository’s **Actions** tab. Details and remaining hardware checks: [docs/HARDENING.md](docs/HARDENING.md).

## Project layout

```text
shared/       Protocol schemas, arena configuration and release metadata
server/       Authoritative simulation, rooms and HTTP/WebSocket server
web/          Display, phone controller, audio and Canvas rendering
web/public/   Ready-to-use baked runtime artwork and sprite metadata
art/          Original images, Blender generators and Godot VFX sources
deploy/       Docker, Compose and reverse-proxy examples
docs/         Gameplay, architecture notes and screenshot gallery
scripts/      Verification, screenshot capture and development helpers
```

The baked runtime art is included: **Blender and Godot are not needed to run the game**. Optional art rebuilding and third-party credits: [art/README.md](art/README.md), [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Generated scenes, download caches, local release reports, secrets and browser profiles are excluded from Git—not deleted from the working project.

## Release

**App:** 0.1.4 · **asset cache:** `20261208-thumbs-1`. Artwork and metadata use versioned URLs; JS/CSS use content-hashed filenames. Existing game tabs need one normal reload after a deployment, not a storage reset.

## Licence

**Free to use and modify for non-commercial purposes.** Original code uses [PolyForm Noncommercial 1.0.0](LICENSES/PolyForm-Noncommercial-1.0.0.md); original artwork, screenshots and documentation use [CC BY-NC 4.0](LICENSES/CC-BY-NC-4.0.txt). Follow the applicable notice/attribution requirements when sharing. Commercial use requires separate permission from the owner.

This is **source-available, not OSI open source**. See [licence scope](LICENSE.md) and [third-party notices](THIRD_PARTY_NOTICES.md); third-party components retain their existing licences.
