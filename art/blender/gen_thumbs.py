#!/usr/bin/env python3
"""Generate crisp 320x180 WebP arena selector thumbnails by compositing base + mid + fg layers."""
import os
from PIL import Image

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
ROOT_DIR = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
MASTERS_DIR = os.path.join(ROOT_DIR, "art", "masters", "arenas")
ASSETS_DIR = os.path.join(ROOT_DIR, "web", "public", "assets")
THUMBS_DIR = os.path.join(ASSETS_DIR, "thumbs")
os.makedirs(THUMBS_DIR, exist_ok=True)

ARENAS = [
    ("depot", "arena_base.png", None, "arena_fg.png"),
    ("cryo", "arena_cryo_base.png", "arena_cryo_mid.png", "arena_cryo_fg.png"),
    ("foundry", "arena_foundry_base.png", "arena_foundry_mid.png", "arena_foundry_fg.png"),
    ("neon", "arena_neon_base.png", "arena_neon_mid.png", "arena_neon_fg.png"),
    ("greenhouse", "arena_greenhouse_base.png", "arena_greenhouse_mid.png", "arena_greenhouse_fg.png"),
    ("orbital", "arena_orbital_base.png", "arena_orbital_mid.png", "arena_orbital_fg.png"),
    ("carnival", "arena_carnival_base.png", "arena_carnival_mid.png", "arena_carnival_fg.png"),
    ("saloon", "arena_saloon_base.png", "arena_saloon_mid.png", "arena_saloon_fg.png"),
    ("tactical", "arena_tactical_base.png", "arena_tactical_mid.png", "arena_tactical_fg.png"),
    ("haunted", "arena_haunted_base.png", "arena_haunted_mid.png", "arena_haunted_fg.png"),
    ("pirate", "arena_pirate_base.png", "arena_pirate_mid.png", "arena_pirate_fg.png"),
    ("holodeck", "arena_holodeck_base.png", "arena_holodeck_mid.png", "arena_holodeck_fg.png"),
]


def main():
    for arena_id, base_f, mid_f, fg_f in ARENAS:
        base_p = os.path.join(MASTERS_DIR, base_f)
        if not os.path.exists(base_p):
            print(f"SKIP {arena_id}: missing {base_f}")
            continue
        img = Image.open(base_p).convert("RGBA")
        for layer_f in (mid_f, fg_f):
            if layer_f:
                lp = os.path.join(MASTERS_DIR, layer_f)
                if os.path.exists(lp):
                    ov = Image.open(lp).convert("RGBA")
                    img = Image.alpha_composite(img, ov)
        thumb = img.convert("RGB").resize((320, 180), Image.Resampling.LANCZOS)
        out_p = os.path.join(THUMBS_DIR, f"{arena_id}.webp")
        thumb.save(out_p, format="WEBP", quality=86, method=6)
        print(f"THUMB_OK: {arena_id} -> {out_p} ({os.path.getsize(out_p)} bytes)")


if __name__ == "__main__":
    main()
