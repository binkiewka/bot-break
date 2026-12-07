# Art sources and optional rebuilding

The complete baked runtime asset set is in `web/public/assets/`. A normal install/build/test does **not** require Blender, Godot, Python or downloaded Poly Haven originals.

This directory keeps original images, decal textures, generator scripts, shader sources and the provenance manifest. `art/manifest.json` records generated scene paths too; those paths describe pipeline outputs, not files guaranteed to be checked in. Blender scenes in `art/blender/blend/`, render frames in `art/blender/tmp/`, and re-downloadable `art/polyhaven/` files remain local and are excluded from Git. Nothing is removed from the original working project.

## Optional rebuild

The existing art pipeline was produced with Blender 5.2.4/Cycles (OptiX where available), Godot 4.7.2 and Python/Pillow. These are historical production tool versions, not claims about current upstream releases. Put `blender` and `godot` on PATH. Hardware/backend differences can change rendered pixels; a rebuild is not promised to be bit-identical.

1. Read [third-party notices](../THIRD_PARTY_NOTICES.md).
2. If rebuilding the photoreal arena layers, fetch their CC0 sources with `python3 art/blender/fetch_polyhaven.py` (network download), then run `python3 art/blender/gen_depot_decals.py` and `python3 art/blender/gen_range_decals.py`. Preview composites require already-baked arena layers; use them after rendering to inspect the results. Generated previews go to ignored `artifacts/art-previews/`.
3. Generate the current six Depot and six Range backgrounds:

   ```sh
   blender -b --python art/blender/build_depot_arenas.py
   blender -b --python art/blender/build_range_arenas.py
   ```

4. For original bots/pickups, run `build_bots.py`, `build_extra_bots.py`, `build_arena_bots.py` and `build_boosters.py` through Blender in `art/blender/`, followed by the corresponding `pack_extra_bots.py`, `pack_arena_bots.py` and `pack_boosters.py` Python packers. The original bot generator writes its own atlas metadata.
5. For Range targets, run `blender -b --python art/blender/build_range_targets.py`, then `python3 art/blender/pack_range_targets.py`.
6. After creating the base bot `.blend` scenes, follow [Night Division polish](../docs/NIGHT-DIVISION-POLISH.md) to bake machinery, portraits and the expressive runner atlas. The expressive packer also uses the included original runner atlas.
7. Godot VFX source projects and bake scripts live in `art/godot-vfx/`; run the appropriate depot/range bake script using the existing project, for example:

   ```sh
   godot --rendering-driver opengl3 --path art/godot-vfx --script res://scripts/bake_depot_vfx.gd
   godot --rendering-driver opengl3 --path art/godot-vfx --script res://scripts/bake_range_vfx.gd
   ```

Inspect layers, target clearance and sprite metadata after any rebake. Do not silently change the calibrated camera/coordinates. Rebuild the web app after changing runtime assets, and bump the release/cache version for a later authorized deployment.
