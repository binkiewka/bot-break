# Contributing

By submitting an original contribution for inclusion, you agree to offer it under the applicable project licence: PolyForm Noncommercial 1.0.0 for software, and CC BY-NC 4.0 for artwork/documentation. See [licence scope](LICENSE.md). Do not submit material you lack permission to contribute, or assume that third-party material can be relicensed. Discuss significant changes with the owner first.

For local development, follow the README, then run:

```sh
pnpm build
pnpm typecheck
pnpm test
node scripts/simulation-check.mjs
pnpm exec playwright install chromium
node scripts/browser-smoke.mjs
```

Keep simulation and hit coordinates authoritative in `shared/` and `server/`; avoid display-only position patches. Add regression coverage for lifecycle, permission, scoring or effect changes. Do not commit `.env` files, tokens, local browser profiles, container inspections or release backup archives. Never run disruptive security probes against a public deployment.

For UI/art changes, refresh relevant real screenshots and inspect them. Do not claim automated viewport captures establish physical sensor feel or TV frame rate. A PR is not deployment permission.
