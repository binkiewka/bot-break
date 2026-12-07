# BOT BREAK — Architecture & Stack Breakdown

**"Point your phone. Recall the rogue bots. Leave the poor cleaner alone."**

BOT BREAK is designed around a **hybrid offline-baked 2.5D art pipeline + ultra-lightweight real-time web runtime**. Heavy 3D path-tracing and shader rendering happen *once at build/authoring time* on a workstation GPU, while the runtime targets smooth browser rendering with a CPU-only game server and zero app install. Frame rate and motion latency still require testing on the intended TV/phone hardware.

---

## High-Level Runtime Architecture

```mermaid
flowchart LR
  subgraph Art["Offline Art Pipeline (Build-Time Only)"]
    AI["AI Image Generator<br/>Logo + Depot Posters"] --> Blend["Blender 5.2.4 LTS (Cycles OptiX)<br/>1080p Diorama + 384x384 Bot Sheets"]
    Godot["Godot 4.7.2 (OpenGL3 SubViewport)<br/>5 Custom .gdshader VFX Strips"] --> Assets["web/public/assets/*.png + .json"]
    Blend --> Assets
    AI --> Assets
  end

  subgraph Server["Authoritative Game Server (CPU-Only Node 24)"]
    Express["Express HTTP<br/>/health, /api/rooms, Static SPA"]
    WS["ws + zod WebSocket Server (/ws)<br/>16ms-coalesced cursor_batch + 30Hz snapshots"]
    Sim["MatchSimulation + RoomManager<br/>3-Wave PRNG + Front-to-Back Hit Resolver"]
    Express --- WS --- Sim
  end

  subgraph Clients["Zero-Install Browser Clients"]
    Display["Big Screen Display (/display)<br/>Canvas 2D (1920x1080 letterboxed) + WebAudio SFX"]
    Phone["Phone Controller (/controller)<br/>DeviceOrientation (W3C 3x3 + 1-Euro) or Trackpad"]
  end

  Caddy["Caddy HTTPS Reverse Proxy<br/>TLS + WebSocket Upgrade"]
  Assets --> Express
  Display <-->|"HTTPS / WSS"| Caddy
  Phone <-->|"HTTPS / WSS"| Caddy
  Caddy <--> Server
```

---

## What Was Used for What

| Layer | Technology / Tool | Exact Files | Why It Was Chosen |
| :--- | :--- | :--- | :--- |
| **3D Diorama & Bot Sprites** | **Blender 5.2.4 LTS** (Cycles OptiX GPU, AgX tone mapping, Blackman-Harris filter) + Python Pillow packer | `art/blender/build_arena.py`, `art/blender/build_extra_arenas.py`, `art/blender/build_more_arenas.py`, `art/blender/build_bots.py`, `art/blender/build_extra_bots.py`, `art/blender/build_arena_bots.py`, `art/blender/build_boosters.py`, `art/blender/blend/*.blend` | Pre-renders **6 distinct `1920×1080` 3D arenas** with **3-layer holdout passes (`base` / `mid` / `fg`)** for sloped ramps, X-crossing overpass bridges, and occluding tunnels (`getLaneYAtX` + `isLaneOccludedAtX`), plus `384×384`-per-frame sprite sheets for **12 bots/distractors** and **4 floating 3D boosters** (`2×`, `Magnet`, `Freeze`, `Mystery ?`) with zero 3D GPU load on player devices. |
| **2D Shader VFX Strips** | **Godot 4.7.2** (`SubViewport` OpenGL3 offline baker, `.gdshader`) | `art/godot-vfx/project.godot`, `art/godot-vfx/scripts/bake_vfx.gd`, `art/godot-vfx/shaders/*.gdshader` | Authors reactive GPU shader effects (expanding recall pulse, confetti hit burst, crisp miss ring, rotating Priority Gold aura, sad Cleaner cloud) and bakes them into `2048×256` transparent PNG strips (`vfx_*.png`) that composite cleanly in Canvas 2D. |
| **Posters & Brand Identity** | **AI Image Generation** | `art/images/depot_logo.png`, `poster_incident.png`, `poster_cleaner.png` | Generates the BOT BREAK emblem and playful in-world factory safety posters, which are UV-mapped directly onto the 3D Blender arena walls. |
| **Shared Contract & Math** | **TypeScript** + **Zod** (`@bot-break/shared`) | `shared/src/constants.ts`, `shared/src/protocol.ts`, `shared/src/stage.ts`, `shared/src/motion.ts` | Single source of truth shared between server, clients, and tests for `1920×1080` letterbox projection, WebSocket schemas, bot hit radii/scores, and W3C 3D phone-to-stage motion math. |
| **Authoritative Server** | **Node.js 24** + **Express** + **`ws`** | `server/src/index.ts`, `server/src/room-manager.ts`, `server/src/simulation.ts`, `server/src/hit-resolver.ts` | Owns room codes, host/seat tokens (redacted from public snapshots), 30 Hz conveyor simulation (`mulberry32` seeded PRNG), front-to-back deterministic hit resolution, `300 ms` tag cooldown, `commandId` dedup, immediate `16 ms`-coalesced cursor relays, `30 s` disconnect grace windows, and single-use `60 s` display-confirmed `pairTicket` joins. |
| **Big-Screen TV / PC Display** | **Vite** + **TypeScript** + **HTML5 Canvas 2D** | `web/src/display/DisplayView.ts`, `ArenaRenderer.ts`, `CursorLayer.ts`, `web/src/styles.css` | Zero-install `100dvh` responsive display combining the baked 3D backdrop, foreground holdout mask, animated bot sprite sheets, Godot VFX strips, and smooth `1 - exp(-26 * dt)` interpolated player reticles at 60 FPS, plus QR room/pair codes, mouse, and keyboard (`Arrows` + `Space`) support. |
| **Procedural Audio** | **Browser WebAudio API** | `web/src/display/AudioEngine.ts` | Synthesizes recall pulses, distinct hit chimes per bot type, Cleaner mope alert, PA chimes, and countdown beeps on the fly with zero external audio files or licensing baggage. |
| **Mobile Controller** | **Web Browser** (`DeviceOrientationEvent`, **1€ Filter**, **Pointer Events**, Vibration API, Screen Wake Lock) | `web/src/controller/ControllerView.ts`, `MotionInput.ts`, `TrackpadInput.ts`, `web/src/shared/OneEuroFilter.ts` | Three-stage flow (**Join → Calibrate & Setup → Full-Screen Trigger**) that maps `+Y_screen` (TV-remote grip) via W3C 3×3 rotation matrices + `OneEuroFilter(2.8, 22.0, 1.0)` at `50 Hz`, with instant **Trackpad** fallback when sensors or HTTPS permissions are unavailable. |
| **Tests & Tooling** | **Vitest** + **`tsx`** + **pnpm workspaces** | `server/src/__tests__/spike.test.ts`, `server/tests/*.test.ts`, `scripts/browser-smoke.mjs` | Verifies stage letterbox invariance, motion projection, hit resolution, Cleaner `-1` once-only rule, Gold Return caps, single-use pair tickets, disconnect grace resumption, and live WebSocket relays. |
| **HTTPS & Production Container** | **Docker (`node:24-alpine`)** + **Caddy** | `deploy/Dockerfile`, `deploy/compose.yaml`, `deploy/Caddyfile.example`, `scripts/dev-https.sh` | Packages server + static bundle into a CPU-only, non-root Alpine image behind a Caddy HTTPS/WSS reverse proxy (required by mobile browsers to unlock `DeviceOrientation`). |

---

## Coordinate System, Motion Aiming & Sync Details

1. **Aspect-Invariant Stage Coordinates (`shared/src/stage.ts`)**
   - All coordinates live in normalized `[0, 1] × [0, 1]` space over a `1920×1080` (`16:9`) stage.
   - Displays use `computeLetterboxRect` + `ResizeObserver` so wide monitors, `4:3` windows, and `1080p` TVs preserve exact visual framing and hit alignment without scrolling.
   - Hit checks use `aspectCorrectedDistance` (`Δx * (16/9)` vs `Δy`) so bot hitboxes are true circles on screen.

2. **TV-Remote Motion Physics (`shared/src/motion.ts`)**
   - Mobile phones apply `R = Rz(α) · Rx(β) · Ry(γ) · Rz(-screenAngle)` to compute the world pointing ray.
   - **Why `+Y_screen` instead of `-Z_screen`:** Pointing the top edge of the phone (`+Y_screen`) toward the TV for natural `0°–64°` tilts isolates wrist twist/roll cleanly (`0.0°` roll cross-talk); if a player holds the phone upright (`>= 64°`), calibration automatically switches to `-Z_screen` (camera forward).
   - **Low-latency smoothing chain:** `DeviceOrientation` → decoupled yaw (`±16°`) & pitch (`±11°`) → `OneEuroFilter(2.8, 22.0, 1.0)` + `0.0012` deadzone → `50 Hz` WS `aim` → `16 ms`-coalesced server `cursor_batch` → `1 - exp(-26 * dt)` Canvas lerp.

3. **Explicitly Deferred / Optional Post-v1**
   - **Real-time Godot Web export:** Kept offline as a `.gdshader` VFX baker (`art/godot-vfx/`) so v1 stays lightweight without shipping a heavy WebAssembly 3D engine to smart TVs or mobile browsers.
   - **Android TV Launcher App:** Deferred post-v1; `/display` already runs cleanly fullscreen in modern desktop and TV browsers.

## Reliability boundaries

- `server/src/connection-limits.ts` owns bounded output and per-connection token buckets.
- `server/src/index.ts` owns room-scoped host authority, exclusive seat/socket binding, idempotent joins, stale-owner-safe cleanup and shared initial synchronization.
- `server/src/room-manager.ts` permits options/start in Warm-Up and next-shift/rematch from Results; tournament totals are frozen once before reset.
- `server/src/simulation.ts` keeps Freeze independent of arena event cleanup and scoring.
- `web/src/display/SnapshotBuffer.ts` interpolates observed server positions without inventing effect-blind physics; stale targets stop moving.
- `web/src/shared/wsClient.ts` owns server-clock estimation, no-pong/open deadlines, abandoned-socket isolation and reconnect backoff.
- `web/src/display/ArenaRenderer.ts` loads the selected arena independently of other backdrops, with explicit essential-asset retry; common decoration is optional.

See [docs/HARDENING.md](docs/HARDENING.md) for test commands and limits. Rendering at 60 FPS on every TV is a target, not a measured hardware guarantee.
