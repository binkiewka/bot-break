# Reliability and verification

## Local verification

Use Node 22 LTS or 24+ and pnpm 10+:

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm typecheck
pnpm test
node scripts/simulation-check.mjs
node scripts/browser-smoke.mjs
```

The browser runner requires Chromium. Run `pnpm exec playwright install chromium` when appropriate, or supply an existing browser with `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/path/to/chrome`. Browser and simulation scripts import built output, so rebuild after changing runtime source. `pnpm test:browser` and `pnpm test:simulation` include that build automatically.

The browser runner starts an isolated loopback server on a random port and closes its browser/server on exit. It tests asset failure/retry, trackpad input with unavailable `randomUUID`, reload resumption, all arenas, actual countdown/gameplay, transport interruption and results replay. Its controlled fault pauses the controller's server receive stream and temporarily refuses new upgrades; `setOffline` alone does not reliably interrupt established browser WebSockets. Screenshots/receipts currently go to `artifacts/hardening-20261207/browser/`.

## Ownership and match invariants

- A host's authority belongs to its authenticated display room, not a reusable socket-wide boolean.
- A seat has one current owning connection. Superseded connections cannot aim/tag, disconnect the replacement or remove its voice entry. A same-room display may still intentionally own its local mouse seat.
- Repeated joins from one bound socket are idempotent. Page reload starts a fresh aim-sequence acceptance window; obsolete owners are invalidated first.
- Display, seat and approved pairing synchronization include current snapshot, cursors, voice roster and frozen results when available. Timed modifiers are restored from current room state using server time.
- Options/start are Warm-Up actions. Next Shift and Rematch require Results. Explicit Return to Warm-Up is the host's abort/reset path. Score banking is idempotent before the next shift resets counters.
- Freeze has its own deadline and does not discard reversal cleanup or underlying Fever/High Noon scoring.
- Display motion uses a bounded one-snapshot interpolation delay, normally about 33 ms plus transport delay. Targets never extrapolate indefinitely on a lost connection; the display marks snapshots stale after 2 seconds.
- Accuracy measures successful accepted shots divided by accepted shots; armor cracks count, rejected/cooldown attempts do not, and Magnet's multiple recalls do not become multiple shots. Existing score values and pickup economy are unchanged.

## Resource controls

- WebSocket payload maximum: 64 KiB; malformed/oversize frame errors terminate that connection rather than the process.
- Per-connection token buckets: 120 messages/s with 240 burst; 128 KiB/s with 256 KiB burst; general actions 20/s with 40 burst; tags 10/s with 15 burst; voice signalling 60/s with 120 burst. Scoring cooldowns remain separate.
- Replaceable snapshots/cursors are dropped above 128 KiB queued output; connections above 1 MiB queued output are terminated. Invalid/cooldown/jammed shot receipts are private to their sender.
- A server heartbeat runs every 15 seconds and evicts connections missing the next pong. Browser open/no-pong deadlines are 8 seconds (checked on the 2-second ping cadence); reconnect does not wait for a dead close handshake. Backoff is jittered and capped at 15 seconds.
- Unjoined sockets have a 10-second join deadline. Overall live rooms, live WebSockets, per-IP WebSockets, per-IP room creation/summary/upgrade rates, and idle/empty room TTLs are bounded and env-configurable (defaults: 64 rooms, 256 WebSockets, 16 WebSockets/IP, 10 room creates/min/IP, 60 summary lookups/min/IP, 15 min idle room TTL in warm-up/results, 5 min empty room TTL). Occupied active matches are never evicted on idle timeout; rooms that everyone leaves mid-round keep a full `EMPTY_ROOM_TTL_MS` reconnect window from the last disconnect and then expire cleanly. Idle display tabs receive `ROOM_IDLE_EXPIRED` (close code `4000`) and stop auto-reconnecting.
- Client IP resolution is consistent across HTTP and WebSocket upgrades using `TRUST_PROXY_HOPS` (default `1`) and optional `TRUST_CF_CONNECTING_IP` (default `false`, only for Cloudflare-locked origins). HTTP limiter keys and inactive room/cursor/ticket records are periodically swept.

These are bounded safeguards, not a certified capacity rating. The service remains single-process and in-memory: a restart loses active rooms. Keep the runtime behind the intended trusted reverse proxy; application bounds do not replace edge admission controls.

## Delivery and rollback

See [the deployment guide](../deploy/README.md). Retain the preceding image and verify served bundle identity, then repeat join/reconnect/complete-shift checks through the real HTTPS proxy. Operator-specific container inspections, source backups and incident reproductions are deliberately excluded from Git under `artifacts/`; they are not required to build or test the game.

## Remaining qualification

Physical iOS/Android orientation permission, calibration feel, TV frame rate, decoded image memory and real multi-device voice/acoustic/ICE recovery require hardware testing. Arena picker buttons now use small WebP thumbnails (`web/public/assets/thumbs/*.webp`), and match start / Next Shift controls wait until the host's target arena assets are loaded (preloading upcoming tour arenas in the background). Heavy UI reorganization, voice subsystem refactoring, distributed rate limiting, persistent rooms and deployment were deliberately not mixed into this repair.
