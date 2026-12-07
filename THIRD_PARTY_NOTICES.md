# Third-party materials and credits

## Poly Haven

The art-generation pipeline uses HDRIs, textures and props from **[Poly Haven](https://polyhaven.com/)**, provided under **[CC0](https://polyhaven.com/license)**. Source asset identifiers are listed in [art/blender/fetch_polyhaven.py](art/blender/fetch_polyhaven.py). This is a credit, not a claim that Poly Haven endorses BOT BREAK.

Downloaded originals under `art/polyhaven/` are a re-fetchable local cache and are excluded from Git. Their rendered appearance may be present in the included baked runtime art. Their CC0 status does not grant rights over unrelated original project materials.

## Original artwork

Original game artwork and its generation methods are recorded in [art/manifest.json](art/manifest.json). Some original logo/poster source images are recorded there as image-generator output; the runtime arena/actor pipeline uses Blender and Godot. Original project artwork is offered under CC BY-NC 4.0 to the extent contributors hold the necessary rights; see [licence scope](LICENSE.md). This does not relicense independently reusable CC0 components.

## Fonts

Decal generators use locally installed DejaVu or Liberation fonts when available and Pillow's fallback otherwise. Font files are not bundled in this repository. Rebuilders should review the terms of their installed fonts.

## Software dependencies

JavaScript dependencies and exact resolved versions are in [pnpm-lock.yaml](pnpm-lock.yaml) and the workspace package manifests. Their licences remain those distributed by their respective maintainers; package licence notices must be preserved when redistributing dependencies. Blender, Godot, Python/Pillow, Docker and Caddy are external tools, not redistributed application source in this repository.

## Project licence

Original code is licensed under PolyForm Noncommercial 1.0.0; original artwork, screenshots and documentation are licensed under CC BY-NC 4.0. See [LICENSE.md](LICENSE.md) and the complete terms in `LICENSES/`. These are non-commercial, source-available terms, not an OSI open-source licence. Third-party source assets/dependencies keep their own terms.
