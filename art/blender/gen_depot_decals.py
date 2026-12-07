#!/usr/bin/env python3
"""Generate weathered PBR industrial signage decals for all 6 Depot Conveyor arenas,
and composite rendered 3-layer arena previews for visual inspection.
"""
import os
import sys
from PIL import Image, ImageChops, ImageDraw, ImageFont

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
ROOT_DIR = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
TEX_DIR = os.path.join(SCRIPT_DIR, "textures")
PH_DIR = os.path.join(ROOT_DIR, "art", "polyhaven", "textures")
OUT_ASSETS = os.path.join(ROOT_DIR, "web", "public", "assets")
SCRATCH_DIR = os.path.join(ROOT_DIR, "artifacts", "art-previews")

os.makedirs(TEX_DIR, exist_ok=True)
os.makedirs(SCRATCH_DIR, exist_ok=True)


def load_font(size: int, bold: bool = True):
    candidates = [
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf" if bold else "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
    ]
    for p in candidates:
        if os.path.exists(p):
            return ImageFont.truetype(p, size)
    return ImageFont.load_default()


def apply_weathering(img: Image.Image, ph_tex: str, alpha: float = 0.24, darken: float = 0.90) -> Image.Image:
    base = img.convert("RGBA")
    p = os.path.join(PH_DIR, ph_tex, "diff.jpg")
    if os.path.exists(p):
        tex = Image.open(p).convert("RGBA").resize(base.size, Image.Resampling.LANCZOS)
        mult = ImageChops.multiply(base, tex)
        base = Image.blend(base, mult, alpha)

    # Subtle edge vignette & rivets
    w, h = base.size
    vig = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    dv = ImageDraw.Draw(vig)
    for b in range(12):
        a = int(11 * (12 - b) / 12)
        dv.rectangle((b * 2, b * 2, w - 1 - b * 2, h - 1 - b * 2), outline=(0, 0, 0, a), width=2)
    base = Image.alpha_composite(base, vig)

    if darken < 0.99:
        dark = Image.new("RGBA", base.size, (0, 0, 0, 255))
        base = Image.blend(dark, base, darken)
    return base.convert("RGB")


def draw_centered(draw: ImageDraw.ImageDraw, cx: int, cy: int, text: str, font, fill, stroke_w=0, stroke_fill=(0, 0, 0)):
    bbox = draw.textbbox((0, 0), text, font=font, stroke_width=stroke_w)
    tw = bbox[2] - bbox[0]
    th = bbox[3] - bbox[1]
    draw.text((cx - tw // 2, cy - th // 2 - bbox[1]), text, font=font, fill=fill, stroke_width=stroke_w, stroke_fill=stroke_fill)


def make_banner(filename: str, title: str, subtitle: str, bg_col, accent_col, text_col, ph_tex: str, hazard: bool = False):
    w, h = 1024, 224
    img = Image.new("RGB", (w, h), bg_col)
    d = ImageDraw.Draw(img)

    # Recessed industrial plate border
    d.rectangle((10, 10, w - 10, h - 10), outline=accent_col, width=7)
    d.rectangle((22, 22, w - 22, h - 22), outline=(210, 220, 232), width=2)

    if hazard:
        stripe_h = 24
        for x in range(-h, w + h, 36):
            d.polygon([(x, 10), (x + 18, 10), (x + 2, 10 + stripe_h), (x - 16, 10 + stripe_h)], fill=accent_col)
            d.polygon([(x, h - 10 - stripe_h), (x + 18, h - 10 - stripe_h), (x + 2, h - 10), (x - 16, h - 10)], fill=accent_col)

    # Corner bolts
    for rx in (38, w - 38):
        for ry in (38, h - 38):
            d.ellipse((rx - 8, ry - 8, rx + 8, ry + 8), fill=(185, 194, 206), outline=(28, 32, 40), width=2)

    f_title = load_font(46, bold=True)
    f_sub = load_font(20, bold=True)
    draw_centered(d, w // 2, h // 2 - 20, title, f_title, text_col, stroke_w=3, stroke_fill=(12, 16, 22))
    draw_centered(d, w // 2, h // 2 + 40, subtitle, f_sub, accent_col, stroke_w=2, stroke_fill=(12, 16, 22))

    out = apply_weathering(img, ph_tex, alpha=0.28, darken=0.92)
    out.save(os.path.join(TEX_DIR, filename), "PNG")
    print(f"DECAL: {filename}")


def generate_all_decals():
    make_banner(
        "depot_bay_sign.png",
        "DISPATCH BAY 01 // BOT BREAK",
        "AUTHORIZED RECALL PERSONNEL ONLY  •  WATCH FOR BELT REVERSALS",
        bg_col=(20, 32, 54),
        accent_col=(240, 118, 32),
        text_col=(236, 242, 250),
        ph_tex="metal_plate_02",
        hazard=True,
    )
    make_banner(
        "cryo_bay_sign.png",
        "COLD STORAGE BAY -40°C",
        "SUB-ZERO CHILL TUNNELS ACTIVE  •  CRYO GUST WARNING",
        bg_col=(14, 38, 62),
        accent_col=(72, 218, 248),
        text_col=(228, 248, 255),
        ph_tex="blue_metal_plate",
        hazard=False,
    )
    make_banner(
        "foundry_bay_sign.png",
        "OVERCLOCK FOUNDRY // BAY 03",
        "MOLTEN SMELTER SHAFTS  •  EXTREME HEAT OVERPASS",
        bg_col=(36, 22, 16),
        accent_col=(248, 152, 34),
        text_col=(255, 236, 205),
        ph_tex="metal_grate_rusty",
        hazard=True,
    )
    make_banner(
        "neon_bay_sign.png",
        "QUANTUM LAB 04 // NEON SECTOR",
        "HIGH-ENERGY GATE ACTIVE  •  TELEPORT GLITCH SURGE ZONE",
        bg_col=(18, 14, 38),
        accent_col=(224, 68, 232),
        text_col=(180, 246, 255),
        ph_tex="blue_metal_plate",
        hazard=False,
    )
    make_banner(
        "greenhouse_bay_sign.png",
        "BIO-DOME NURSERY // SECTOR 05",
        "HYDROPONIC TERRACE RAMP  •  SPORE BLOOM CONTAINMENT",
        bg_col=(18, 36, 26),
        accent_col=(214, 146, 68),
        text_col=(226, 250, 228),
        ph_tex="dark_wooden_planks",
        hazard=False,
    )
    make_banner(
        "orbital_bay_sign.png",
        "ORBITAL CARGO DECK // DOCK 06",
        "MAG-BRIDGE CROSSOVER  •  ZERO-G AIRLOCK DECOMPRESSION",
        bg_col=(14, 22, 38),
        accent_col=(56, 214, 246),
        text_col=(230, 242, 255),
        ph_tex="metal_plate_02",
        hazard=True,
    )


def composite_all():
    arenas = [
        ("depot", "arena_base.png", None, "arena_fg.png"),
        ("cryo", "arena_cryo_base.png", "arena_cryo_mid.png", "arena_cryo_fg.png"),
        ("foundry", "arena_foundry_base.png", "arena_foundry_mid.png", "arena_foundry_fg.png"),
        ("neon", "arena_neon_base.png", "arena_neon_mid.png", "arena_neon_fg.png"),
        ("greenhouse", "arena_greenhouse_base.png", "arena_greenhouse_mid.png", "arena_greenhouse_fg.png"),
        ("orbital", "arena_orbital_base.png", "arena_orbital_mid.png", "arena_orbital_fg.png"),
    ]
    for name, b_file, m_file, f_file in arenas:
        b_path = os.path.join(OUT_ASSETS, b_file)
        if not os.path.exists(b_path):
            print(f"SKIP missing {b_path}")
            continue
        comp = Image.open(b_path).convert("RGBA")
        if m_file:
            m_path = os.path.join(OUT_ASSETS, m_file)
            if os.path.exists(m_path):
                comp = Image.alpha_composite(comp, Image.open(m_path).convert("RGBA"))
        f_path = os.path.join(OUT_ASSETS, f_file)
        if os.path.exists(f_path):
            comp = Image.alpha_composite(comp, Image.open(f_path).convert("RGBA"))
        out = os.path.join(SCRATCH_DIR, f"comp_{name}.png")
        comp.convert("RGB").save(out, "PNG")
        print(f"COMPOSITED: {out}")


if __name__ == "__main__":
    if "--composite" in sys.argv:
        composite_all()
    else:
        generate_all_decals()
