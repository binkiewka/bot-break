#!/usr/bin/env python3
"""Export runtime 1920x1080 WebP arena layers from lossless PNG masters in art/masters/arenas/.

- Keeps lossless PNGs in art/masters/arenas/ as archival masters.
- Writes opaque *_base.webp (RGB, quality=90, method=6) and transparent
  *_mid.webp / *_fg.webp (RGBA, quality=92, method=6, exact=True) into web/public/assets/.
- Verifies alpha edge fidelity and reports exact byte savings.
"""
import glob
import os
import sys
from PIL import Image, ImageChops

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
ROOT_DIR = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
MASTERS_DIR = os.path.join(ROOT_DIR, "art", "masters", "arenas")
ASSETS_DIR = os.path.join(ROOT_DIR, "web", "public", "assets")


def export_one(png_path: str):
    fname = os.path.basename(png_path)
    webp_name = os.path.splitext(fname)[0] + ".webp"
    webp_path = os.path.join(ASSETS_DIR, webp_name)

    src = Image.open(png_path)
    is_transparent = fname.endswith(("_mid.png", "_fg.png"))

    if is_transparent:
        rgba = src.convert("RGBA")
        rgba.save(webp_path, format="WEBP", quality=92, method=6, exact=True)
        # Verify alpha fidelity against lossless PNG master
        dec = Image.open(webp_path).convert("RGBA")
        alpha_diff = ImageChops.difference(rgba.getchannel("A"), dec.getchannel("A"))
        max_a_err = alpha_diff.getextrema()[1]
    else:
        rgb = src.convert("RGB")
        rgb.save(webp_path, format="WEBP", quality=90, method=6)
        max_a_err = 0

    png_sz = os.path.getsize(png_path)
    webp_sz = os.path.getsize(webp_path)
    return fname, png_sz, webp_sz, max_a_err


def main():
    pngs = sorted(glob.glob(os.path.join(MASTERS_DIR, "arena_*.png")))
    if not pngs:
        print(f"ERROR: No master PNGs found in {MASTERS_DIR}", file=sys.stderr)
        sys.exit(1)

    total_png = 0
    total_webp = 0
    worst_alpha_err = 0
    for p in pngs:
        fname, psz, wsz, aerr = export_one(p)
        total_png += psz
        total_webp += wsz
        worst_alpha_err = max(worst_alpha_err, aerr)
        pct = 100.0 * (1.0 - wsz / max(1, psz))
        print(f"  {fname:28s}  {psz/1024:7.1f} KB -> {wsz/1024:6.1f} KB  (-{pct:4.1f}%)  max_alpha_err={aerr}")

    saved_pct = 100.0 * (1.0 - total_webp / max(1, total_png))
    print(
        f"\nEXPORTED {len(pngs)} WEBP LAYERS: "
        f"{total_png/1024/1024:.2f} MB -> {total_webp/1024/1024:.2f} MB "
        f"(-{saved_pct:.1f}%), worst_alpha_err={worst_alpha_err}/255"
    )


if __name__ == "__main__":
    main()
