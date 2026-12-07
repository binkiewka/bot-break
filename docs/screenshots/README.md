# Screenshot provenance

These are real captures of an isolated local production build of BOT BREAK 0.1.2, with fictional player **Alex**. They are not generated images or composited mockups. Matches start through normal UI controls and run with the ordinary game clock; automated pointer inputs score through normal browser controls, while scores, actors and target positions are not injected. Simulation state is observed only to select shots and populated frames. The results screen follows a full 90-second round.

Desktop captures: 1600 × 1000. Controller: a full-page capture using a 390 × 844 viewport, desktop Chromium emulating a phone viewport—not evidence of physical phone sensor behavior. JPEG quality 85, no retouching. PNG originals and diagnostics remain in the Git-ignored `artifacts/readme-captures/originals/` directory. PNG/JPEG captures are consecutive browser frames, not a claim of pixel-identical encoding.

[manifest.json](manifest.json) records release/cache metadata, descriptions, dimensions and SHA-256 hashes.

## Refresh

```sh
pnpm exec playwright install chromium
pnpm screenshots
```

Optionally set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to an installed Chrome/Chromium binary. The driver closes its browser and local server on completion; it does not touch production, personal browser profiles or hardware sensor permissions. It takes roughly two minutes. To refresh just one featured arena without replacing the other captures, set `BOT_BREAK_CAPTURE_ARENA` to `depot`, `neon`, `carnival` or `tactical`; this requires an existing manifest from the same release. Inspect every capture before committing and update README captions/version when appropriate.
