# Night Division visual polish

## Art direction

An industrial toy-depot diorama: graphite/teal structural plates, warm amber safety accents, characterful original bots and restrained atmosphere. Gameplay actors and reticles remain unobscured. No engine/framework migration or additional runtime dependencies were needed for this pass.

## Features

- Blender/Cycles-baked vent fan and rotating amber warning beacon, composited onto the Depot back wall; scanner sweep and light wash.
- Twelve-frame runner travel cycle: suspension, wheels, parcel/antenna motion and blink. The original ten recall frames remain intact.
- Transparent runner, cleaner and cat portraits rendered from their source models.
- Arena-tuned particles/events: frost, furnace glow, holographic strips, pollen and drifting packaging. Reduced FX freezes decorative machinery and suppresses moving particles.
- Industrial lobby, arena-selection tiles, employee-style score cards, compact controls and end-of-shift reports with accuracy and incident summaries.
- Quiet synthesized ambience and physical hit transients; no downloaded audio or microphone permission required. Optional voice chat remains separate.
- English and Polish copy.

## Optional asset rebuild

Build base bot scenes first; see [art sources](../art/README.md). Put the required Blender executable on PATH, then:

```sh
blender -b --python art/blender/build_polish.py
python3 art/blender/pack_polish.py
blender -b --python art/blender/build_runner_polish.py
python3 art/blender/pack_runner_polish.py
pnpm build
```

Packers require Python/Pillow. Atlases stay within the manifest's 2048px limit. Optional fan/beacon load failures do not block game startup. Source/output provenance is recorded in `art/manifest.json`.

## Verification

Use the current unit/type/simulation/browser commands in the README; the browser runner checks actual gameplay with overlapping effects. Physical TV performance, phone sensor feel and acoustic voice quality still need hardware qualification. Deployment is a separate authorized operation; see [self-hosting](../deploy/README.md).
