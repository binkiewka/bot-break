# Gameplay guide

## Controls & Topologies

| Input / Topology | How It Works |
| :--- | :--- |
| **Phone Motion** *(default mobile)* | Tap **Enable Motion**, point comfortably at the TV center, tap **Calibrate & Play** → screen turns into a full-screen **TAP ANYWHERE TO TAG** trigger with **Re-Centre** & **Ready**. |
| **Trackpad** *(mobile fallback)* | Slide thumb on relative pad + tap **TAG** below (instant fallback if motion sensors or permissions are unavailable). |
| **Desk Mouse** | Click **Play with Mouse** on `/display`; move cursor and click to fire recall pulses (unless host enables **Phones Only**). |
| **Keyboard Accessibility** | Focus the stage canvas on `/display`: `Arrow` keys move reticle, `Space` fires a recall pulse. |
| **Multi-Display Party** | Open `/display?room=<CODE>` on secondary screens, or click **Pair Phone** for a single-use `60 s` ticket with display-side confirmation. |

---

## Arenas, Boosters, Bots & Game Modes

### 12 Arenas Across Two Six-Shift Themes
Each arena renders through a **3-layer depth pipeline (`base` + `mid` + `fg`)** so upper sloped bridges cross cleanly over lower tracks and bots disappear inside 3D tunnels where shots are blocked by cover:
- **1 · Night Shift Depot** — Balanced 2-belt sorting floor with **Belt Reversal** surprises.
- **2 · Cold Storage Bay** — **3 stacked frost belts** (`+15%` speed) with **Cryo Freezer Tunnels** obscuring mid/edge spans, starring **Frost Gliders (+2)** & **Cryo Gust** drone flurries.
- **3 · Overclock Foundry** — Flat lower belt crossed dead-center by a **diagonal brass Overpass Bridge** + **Smelter Launch Shafts**, starring **Magma Hoppers (+2)** & **2× Overclock Fever**.
- **4 · Cyber Neon Lab** — Top rail + **3D X-Crossing Diagonal Cyber Interchange** (`+18%` speed) in front of the **Quantum Gate**, starring **Holo-Spheres (+3)** & **Teleport Glitch** surges.
- **5 · Bio-Dome Nursery** — Lower track threading an **Ivy Pergola Tunnel** + elevated **Sloped Sun-Terrace Ramp** beneath a tall twilight **Sky Canopy**, starring **Planter-Bots (+2)** & **Bio-Bloom Swarms**.
- **6 · Orbital Cargo Deck** — **3D X-Crossing Plasma Mag-Bridges** + **Dual Airlock Hatches** against a starport planet viewport, deploying mixed Orbital fleets & **Zero-G Drift** waves.
- Host can pick any arena in Warm-Up or toggle **6-Shift Tour** to play the six arenas in the selected theme back-to-back with cumulative tournament scoring.

**Pop-Up Range** adds six more arenas: Carnival Midway, Wild West Saloon, Tactical Killhouse, Haunted Manor, Pirate Cove and Holo-Deck Range. Its pop-up targets, cover and airborne arcs share the four pickups with Depot. Match options are editable in Warm-Up; finishing a shift is required before advancing a tour.

### 4 Floating Boosters & Mystery Surprises
- **★ 2× Points (`boost_double`)** — Doubles positive target recalls for `8 s` (distractor penalties stay undoubled).
- **🧲 Magnet Sweep (`boost_magnet`)** — Instantly recalls every rogue target on screen while sparing Cleaners, Cats, and Batteries.
- **❄ Time Freeze (`boost_freeze`)** — Slows all bots/drones to `0.30×` speed for `5 s`.
- **🎁 Mystery Box (`mystery_box`)** — Rolls one of **Jackpot (`+4`)**, **Rapid Fire (`110 ms` cooldown for `7 s`)**, **Parcel Stampede**, or **Cat Parade**.

### 12 3D-Rendered Bots & Distractors (16 Total 3D Entities with Boosters)
Matches run across **Warm-Up** (calibrated bullseye + arena preview targets, toggle Ready) → **3 s Countdown** → **90 s 3-Wave Shift** → **Results**:

**Targets (Recall / Shoot):**
- **Runner (`+1`)** — standard orange delivery bot carrying a return parcel.
- **Skipper (`+2`)** — fast hopper with an amber crouch wind-up before jumping lanes.
- **Hover Drone (`+2`)** — flies along an aerial lane (`y ≈ 0.24`) slinging an express crate.
- **Armored Crate (`+3`)** — 2-hit heavy tank crate (first hit cracks armor; second hit breaks it).
- **Gold Return (`+3`)** — priority golden parcel triggering a PA alert (`≤ 2` per round).
- **Frost Glider (`+2`, `cryo_bot`)** — hovering arctic cryo-canister bot featured in Cold Storage Bay & Orbital Deck.
- **Magma Hopper (`+2`, `forge_bot`)** — riveted brass-and-iron furnace walker featured in Overclock Foundry.
- **Holo-Sphere (`+3`, `cyber_orb`)** — fast aerial geodesic sphere with neon halo featured in Cyber Neon Lab & Orbital Deck.
- **Planter-Bot (`+2`, `sprout_bot`)** — ceramic & copper greenhouse bot with twin emerald leaves featured in Bio-Dome Nursery.

**Distractors (Do Not Shoot):**
- **Cleaner #04 (`−1` once)** — harmless floor-sweeping custodian.
- **Depot Cat (`−2` once)** — ginger tabby riding a Roomba vacuum.
- **Battery Bot (`1.5 s EMP Jam`)** — high-voltage canister that jams the shooter's trigger for `1.5 s`.

---
