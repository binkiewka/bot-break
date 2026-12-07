#!/usr/bin/env python3
"""Generate weathered photorealistic decals (blended with PolyHaven PBR grain),
painted wooden target faces, and 3-layer arena composites."""
import math
import os
import sys
from PIL import Image, ImageChops, ImageDraw, ImageEnhance, ImageFilter, ImageFont

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
ROOT_DIR = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
TEX_DIR = os.path.join(SCRIPT_DIR, "textures")
PH_TEX = os.path.join(ROOT_DIR, "art", "polyhaven", "textures")
OUT_ASSETS = os.path.join(ROOT_DIR, "web", "public", "assets")

os.makedirs(TEX_DIR, exist_ok=True)


def load_font(size: int, bold: bool = True):
    candidates = [
        "/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf" if bold else "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
    ]
    for path in candidates:
        if os.path.exists(path):
            return ImageFont.truetype(path, size)
    return ImageFont.load_default()


def load_sans(size: int):
    for path in (
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
    ):
        if os.path.exists(path):
            return ImageFont.truetype(path, size)
    return ImageFont.load_default()


def load_ph_grain(tex_id: str, size: tuple[int, int], brighten: float = 1.15) -> Image.Image:
    p = os.path.join(PH_TEX, tex_id, "diff.jpg")
    if os.path.exists(p):
        im = Image.open(p).convert("RGBA").resize(size, Image.Resampling.LANCZOS)
        return ImageEnhance.Brightness(im).enhance(brighten)
    return Image.new("RGBA", size, (180, 180, 180, 255))


def apply_weathering(img: Image.Image, tex_id: str, strength: float = 0.42, vig: float = 0.35) -> Image.Image:
    w, h = img.size
    grain = load_ph_grain(tex_id, (w, h), 1.25)
    # Soft multiply grain over painted art so wood/metal texture shows through!
    mult = ImageChops.multiply(img.convert("RGB"), grain.convert("RGB"))
    blended = Image.blend(img.convert("RGB"), mult, strength).convert("RGBA")

    # Edge vignette for realistic aged shading
    if vig > 0:
        mask = Image.new("L", (w, h), 255)
        md = ImageDraw.Draw(mask)
        steps = 24
        for i in range(steps):
            frac = i / float(steps)
            val = int(255 * (1.0 - vig * ((1.0 - frac) ** 2)))
            pad_x = int(w * 0.12 * frac)
            pad_y = int(h * 0.14 * frac)
            md.rectangle([pad_x, pad_y, w - pad_x, h - pad_y], outline=val, width=max(2, w // 90))
        mask = mask.filter(ImageFilter.GaussianBlur(radius=max(6, w // 40)))
        dark = Image.new("RGBA", (w, h), (10, 8, 8, 255))
        blended = Image.composite(blended, dark, mask)
    return blended


def draw_centered(draw: ImageDraw.ImageDraw, cx: int, cy: int, text: str, font, fill, stroke_fill=None, stroke_w=0):
    bbox = draw.textbbox((0, 0), text, font=font, stroke_width=stroke_w)
    tw = bbox[2] - bbox[0]
    th = bbox[3] - bbox[1]
    draw.text(
        (cx - tw // 2, cy - th // 2 - bbox[1] // 2),
        text,
        font=font,
        fill=fill,
        stroke_fill=stroke_fill,
        stroke_width=stroke_w,
    )


def draw_rivets(d: ImageDraw.ImageDraw, w: int, h: int, pad: int = 24, r: int = 8):
    for rx, ry in ((pad, pad), (w - pad, pad), (pad, h - pad), (w - pad, h - pad)):
        d.ellipse([rx - r, ry - r, rx + r, ry + r], fill=(72, 76, 82, 255), outline=(22, 24, 28, 255), width=2)
        d.ellipse([rx - r // 2, ry - r // 2, rx, ry], fill=(165, 170, 178, 255))


def generate_decals():
    # 1. Carnival vintage painted wooden marquee sign
    img = Image.new("RGBA", (1024, 256), (34, 14, 14, 255))
    d = ImageDraw.Draw(img)
    d.rectangle([10, 10, 1014, 246], outline=(218, 166, 62, 255), width=10)
    d.rectangle([28, 28, 996, 228], fill=(122, 20, 26, 255), outline=(242, 218, 162, 255), width=4)
    for bx in range(48, 988, 48):
        d.ellipse([bx - 8, 11, bx + 8, 27], fill=(255, 226, 138, 255), outline=(140, 92, 24, 255), width=2)
        d.ellipse([bx - 8, 229, bx + 8, 245], fill=(255, 226, 138, 255), outline=(140, 92, 24, 255), width=2)
    draw_centered(d, 512, 102, "MIDWAY GALLERY", load_font(72), (252, 234, 186, 255), (36, 10, 10, 255), 5)
    draw_centered(d, 512, 182, "STEP RIGHT UP  •  WIN PRIZES", load_sans(32), (248, 198, 76, 255), (28, 8, 8, 255), 3)
    apply_weathering(img, "dark_wooden_planks", 0.36, 0.32).save(os.path.join(TEX_DIR, "carnival_sign.png"))

    # 2. Carnival weathered fairground posters
    for fname, title, sub, bg, accent in [
        ("carnival_poster_l.png", "TIN DUCK", "SHOOT +2 PTS", (18, 68, 82, 255), (250, 204, 78, 255)),
        ("carnival_poster_r.png", "JACKPOT", "RING THE BELL", (134, 24, 32, 255), (252, 232, 178, 255)),
    ]:
        p = Image.new("RGBA", (512, 640), (222, 198, 154, 255))
        pd = ImageDraw.Draw(p)
        pd.rectangle([18, 18, 494, 622], fill=bg, outline=(36, 18, 14, 255), width=8)
        pd.rectangle([34, 34, 478, 606], outline=accent, width=4)
        for rad, col in ((108, (198, 42, 42, 255)), (74, (238, 220, 185, 255)), (40, (198, 42, 42, 255)), (14, (245, 200, 74, 255))):
            pd.ellipse([256 - rad, 290 - rad, 256 + rad, 290 + rad], fill=col, outline=(30, 14, 14, 255), width=3)
        draw_centered(pd, 256, 108, title, load_font(58), accent, (20, 10, 10, 255), 4)
        draw_centered(pd, 256, 502, sub, load_sans(38), (248, 236, 202, 255), (20, 10, 10, 255), 3)
        apply_weathering(p, "brown_planks_07", 0.34, 0.38).save(os.path.join(TEX_DIR, fname))

    # 3. Saloon weathered wooden board & distressed parchment WANTED poster
    s = Image.new("RGBA", (1024, 256), (54, 28, 14, 255))
    sd = ImageDraw.Draw(s)
    sd.rectangle([12, 12, 1012, 244], outline=(24, 12, 6, 255), width=12)
    sd.rectangle([30, 30, 994, 226], fill=(78, 40, 18, 255), outline=(212, 158, 64, 255), width=5)
    draw_centered(sd, 512, 102, "HIGH NOON SALOON", load_font(68), (244, 198, 104, 255), (28, 12, 6, 255), 5)
    draw_centered(sd, 512, 182, "★  SHARPSHOOTERS GALLERY  ★", load_sans(32), (234, 218, 184, 255), (24, 10, 6, 255), 3)
    draw_rivets(sd, 1024, 256, 44, 9)
    apply_weathering(s, "brown_planks_07", 0.48, 0.38).save(os.path.join(TEX_DIR, "saloon_sign.png"))

    w = Image.new("RGBA", (512, 640), (204, 174, 124, 255))
    wd = ImageDraw.Draw(w)
    wd.rectangle([20, 20, 492, 620], outline=(56, 30, 16, 255), width=8)
    wd.rectangle([32, 32, 480, 608], outline=(92, 54, 28, 255), width=3)
    draw_centered(wd, 256, 86, "WANTED", load_font(70), (42, 20, 10, 255))
    wd.rectangle([118, 154, 394, 412], fill=(166, 134, 88, 255), outline=(56, 30, 16, 255), width=6)
    # Detailed cowboy silhouette
    wd.polygon([(148, 228), (364, 228), (336, 212), (176, 212)], fill=(38, 22, 14, 255))
    wd.polygon([(198, 214), (314, 214), (298, 168), (214, 168)], fill=(44, 26, 16, 255))
    wd.ellipse([204, 232, 308, 336], fill=(84, 56, 36, 255), outline=(42, 22, 14, 255), width=4)
    wd.polygon([(204, 288), (308, 288), (296, 336), (216, 336)], fill=(138, 32, 24, 255))
    wd.polygon([(156, 342), (356, 342), (374, 408), (138, 408)], fill=(54, 34, 22, 255))
    draw_centered(wd, 256, 486, "OUTLAW BANDIT", load_font(40), (126, 26, 16, 255))
    draw_centered(wd, 256, 558, "REWARD: +2 PTS", load_sans(32), (44, 22, 12, 255))
    apply_weathering(w, "hessian_230", 0.34, 0.42).save(os.path.join(TEX_DIR, "saloon_wanted.png"))

    # 4. Tactical Killhouse weathered steel banner & industrial hazard tape
    t = Image.new("RGBA", (1024, 256), (30, 35, 42, 255))
    td = ImageDraw.Draw(t)
    td.rectangle([8, 8, 1016, 248], outline=(228, 156, 26, 255), width=8)
    for hx in range(-128, 1152, 64):
        td.polygon([(hx, 14), (hx + 32, 14), (hx + 8, 42), (hx - 24, 42)], fill=(228, 156, 26, 255))
        td.polygon([(hx, 214), (hx + 32, 214), (hx + 8, 242), (hx - 24, 242)], fill=(228, 156, 26, 255))
    draw_centered(td, 512, 104, "KILLHOUSE // BAY 04", load_sans(66), (232, 238, 244, 255), (12, 16, 20, 255), 4)
    draw_centered(td, 512, 174, "LIVE BREACH DRILL  •  CHECK TARGETS", load_sans(30), (242, 174, 40, 255), (12, 16, 20, 255), 2)
    draw_rivets(td, 1024, 256, 36, 9)
    apply_weathering(t, "metal_plate_02", 0.44, 0.36).save(os.path.join(TEX_DIR, "tactical_bay.png"))

    hz = Image.new("RGBA", (1024, 128), (22, 24, 28, 255))
    hd = ImageDraw.Draw(hz)
    for hx in range(-128, 1152, 96):
        hd.polygon([(hx, 0), (hx + 48, 0), (hx - 16, 128), (hx - 64, 128)], fill=(224, 160, 22, 255))
    apply_weathering(hz, "metal_plate_02", 0.45, 0.25).save(os.path.join(TEX_DIR, "tactical_hazard.png"))

    # 5. Weathered Pirate Jolly Roger woven canvas sail emblem
    pf = Image.new("RGBA", (512, 512), (204, 188, 158, 255))
    pfd = ImageDraw.Draw(pf)
    pfd.rectangle([28, 28, 484, 484], fill=(24, 22, 22, 255), outline=(172, 152, 120, 255), width=10)
    pfd.line([(122, 372), (390, 198)], fill=(220, 210, 188, 255), width=26)
    pfd.line([(122, 198), (390, 372)], fill=(220, 210, 188, 255), width=26)
    pfd.ellipse([178, 110, 334, 265], fill=(224, 214, 194, 255))
    pfd.rectangle([212, 232, 300, 296], fill=(224, 214, 194, 255))
    pfd.ellipse([204, 162, 244, 202], fill=(22, 20, 20, 255))
    pfd.ellipse([268, 162, 308, 202], fill=(22, 20, 20, 255))
    pfd.polygon([(256, 202), (242, 228), (270, 228)], fill=(22, 20, 20, 255))
    for tx in (224, 245, 266, 287):
        pfd.line([(tx, 256), (tx, 288)], fill=(22, 20, 20, 255), width=5)
    apply_weathering(pf, "hessian_230", 0.45, 0.42).save(os.path.join(TEX_DIR, "pirate_flag.png"))

    # 6. Holo-Deck radar screen & bulkhead telemetry HUD
    hc = Image.new("RGBA", (512, 256), (8, 16, 32, 255))
    hcd = ImageDraw.Draw(hc)
    hcd.rectangle([8, 8, 504, 248], outline=(20, 210, 255, 255), width=4)
    cx, cy = 128, 128
    for r in (28, 56, 84):
        hcd.ellipse([cx - r, cy - r, cx + r, cy + r], outline=(20, 178, 222, 210), width=2)
    hcd.line([(cx - 92, cy), (cx + 92, cy)], fill=(18, 140, 180, 160), width=2)
    hcd.line([(cx, cy - 92), (cx, cy + 92)], fill=(18, 140, 180, 160), width=2)
    hcd.ellipse([cx + 22, cy - 38, cx + 38, cy - 22], fill=(255, 72, 225, 255))
    hcd.ellipse([cx - 46, cy + 16, cx - 32, cy + 30], fill=(255, 210, 60, 255))
    for i, w_val in enumerate((195, 145, 210, 115, 175)):
        y0 = 42 + i * 38
        hcd.rectangle([250, y0, 475, y0 + 22], fill=(12, 32, 56, 255), outline=(22, 160, 205, 255), width=2)
        hcd.rectangle([254, y0 + 4, 254 + w_val, y0 + 18], fill=(22, 220, 255, 255) if i != 2 else (245, 75, 220, 255))
    for sy in range(0, 256, 4):
        hcd.line([(0, sy), (512, sy)], fill=(0, 0, 0, 42), width=1)
    hc.save(os.path.join(TEX_DIR, "holo_console.png"))

    hb = Image.new("RGBA", (1024, 256), (10, 18, 36, 255))
    hbd = ImageDraw.Draw(hb)
    hbd.rectangle([10, 10, 1014, 246], outline=(24, 214, 255, 255), width=5)
    hbd.rectangle([22, 22, 1002, 234], outline=(225, 72, 215, 170), width=2)
    draw_centered(hbd, 512, 98, "SIMULATION DECK // OMEGA-6", load_sans(54), (118, 240, 255, 255))
    draw_centered(hbd, 512, 176, "HOLOGRAPHIC TARGET MATRIX  •  ONLINE", load_sans(28), (242, 130, 238, 255))
    apply_weathering(hb, "metal_plate_02", 0.22, 0.24).save(os.path.join(TEX_DIR, "holo_hud_back.png"))

    # 7. Painted wooden shooting-gallery target faces (blended over real PolyHaven wood grain!)
    generate_target_faces()
    print(f"GENERATED_DECALS_AND_FACES in {TEX_DIR}")


def generate_target_faces():
    # Helper: weathered wood plaque background + crisp vintage painted enamel illustration
    def make_plaque(bg_col, border_col):
        im = Image.new("RGBA", (512, 512), bg_col)
        d = ImageDraw.Draw(im)
        d.rounded_rectangle([14, 14, 498, 498], radius=38, fill=bg_col, outline=border_col, width=16)
        d.rounded_rectangle([32, 32, 480, 480], radius=26, outline=(240, 224, 188, 210), width=4)
        return im, d

    # Bullseye plaque
    im, d = make_plaque((56, 36, 22, 255), (186, 136, 48, 255))
    for rad, col in ((204, (238, 226, 200, 255)), (164, (194, 34, 34, 255)), (120, (238, 226, 200, 255)), (76, (194, 34, 34, 255)), (34, (238, 192, 58, 255))):
        d.ellipse([256 - rad, 256 - rad, 256 + rad, 256 + rad], fill=col, outline=(36, 20, 14, 255), width=4)
    apply_weathering(im, "brown_planks_07", 0.35, 0.32).save(os.path.join(TEX_DIR, "face_bullseye.png"))

    # Tin Duck painted silhouette plaque
    im, d = make_plaque((20, 74, 86, 255), (226, 174, 54, 255))
    # Duck body, wing, head, orange beak, eye, subtle concentric bullseye on wing
    d.ellipse([94, 232, 408, 412], fill=(242, 188, 44, 255), outline=(42, 24, 10, 255), width=8)
    d.ellipse([160, 272, 336, 376], fill=(214, 134, 28, 255), outline=(42, 24, 10, 255), width=5)
    d.ellipse([282, 114, 404, 236], fill=(24, 126, 94, 255), outline=(22, 38, 30, 255), width=7)
    d.polygon([(388, 162), (468, 184), (392, 214)], fill=(234, 104, 24, 255), outline=(42, 24, 10, 255), width=5)
    d.ellipse([340, 148, 374, 182], fill=(252, 248, 235, 255), outline=(20, 20, 20, 255), width=4)
    d.ellipse([352, 158, 368, 174], fill=(18, 18, 20, 255))
    d.ellipse([212, 294, 284, 366], fill=(208, 38, 38, 255), outline=(248, 238, 214, 255), width=6)
    d.ellipse([236, 318, 260, 342], fill=(248, 238, 214, 255))
    apply_weathering(im, "metal_plate_02", 0.30, 0.30).save(os.path.join(TEX_DIR, "face_duck.png"))

    # Wild West Outlaw painted wooden cutout
    im, d = make_plaque((66, 40, 24, 255), (210, 152, 58, 255))
    # Hat + shadow + skull/bandit face + red bandana + duster coat + sheriff-star target
    d.ellipse([96, 118, 416, 178], fill=(56, 32, 18, 255), outline=(24, 12, 6, 255), width=7)
    d.rounded_rectangle([168, 52, 344, 148], radius=24, fill=(68, 40, 22, 255), outline=(24, 12, 6, 255), width=7)
    d.rectangle([168, 118, 344, 142], fill=(166, 36, 28, 255))
    d.ellipse([172, 152, 340, 304], fill=(224, 182, 138, 255), outline=(44, 24, 14, 255), width=6)
    # Eyes
    d.ellipse([204, 196, 238, 222], fill=(32, 20, 16, 255))
    d.ellipse([274, 196, 308, 222], fill=(32, 20, 16, 255))
    # Red bandana
    d.polygon([(168, 238), (344, 238), (324, 324), (256, 356), (188, 324)], fill=(184, 32, 32, 255), outline=(42, 12, 12, 255), width=6)
    # Coat shoulders
    d.polygon([(84, 480), (144, 326), (368, 326), (428, 480)], fill=(78, 50, 32, 255), outline=(28, 16, 10, 255), width=7)
    # Target ring on chest
    d.ellipse([212, 366, 300, 454], fill=(238, 226, 198, 255), outline=(188, 34, 34, 255), width=10)
    d.ellipse([240, 394, 272, 426], fill=(188, 34, 34, 255))
    apply_weathering(im, "brown_planks_07", 0.36, 0.32).save(os.path.join(TEX_DIR, "face_outlaw.png"))

    # Haunted Phantom painted wood plaque
    im, d = make_plaque((26, 28, 46, 255), (102, 222, 152, 255))
    # Hooded ghostly shroud
    d.ellipse([142, 66, 370, 294], fill=(212, 228, 224, 255), outline=(42, 68, 66, 255), width=8)
    d.polygon([(142, 180), (370, 180), (402, 456), (332, 412), (256, 468), (180, 412), (110, 456)],
              fill=(196, 218, 214, 255), outline=(42, 68, 66, 255), width=8)
    # Glowing eerie ectoplasm eyes & wailing mouth
    d.ellipse([186, 158, 240, 214], fill=(16, 28, 34, 255))
    d.ellipse([272, 158, 326, 214], fill=(16, 28, 34, 255))
    d.ellipse([200, 172, 226, 198], fill=(95, 252, 162, 255))
    d.ellipse([286, 172, 312, 198], fill=(95, 252, 162, 255))
    d.ellipse([222, 236, 290, 310], fill=(18, 30, 36, 255), outline=(95, 252, 162, 255), width=5)
    apply_weathering(im, "dark_wooden_planks", 0.32, 0.36).save(os.path.join(TEX_DIR, "face_ghost.png"))

    # Pirate Corsair painted wooden cutout
    im, d = make_plaque((48, 32, 24, 255), (218, 166, 56, 255))
    # Tricorn hat with skull
    d.polygon([(78, 178), (256, 60), (434, 178), (382, 206), (130, 206)], fill=(28, 28, 34, 255), outline=(218, 166, 56, 255), width=8)
    d.ellipse([226, 110, 286, 168], fill=(236, 226, 206, 255))
    # Face + beard + eye patch + red sash
    d.ellipse([166, 186, 346, 354], fill=(214, 168, 126, 255), outline=(40, 22, 14, 255), width=6)
    d.polygon([(166, 272), (346, 272), (318, 386), (256, 412), (194, 386)], fill=(42, 28, 22, 255))
    d.line([(166, 216), (344, 244)], fill=(18, 18, 22, 255), width=10)
    d.ellipse([268, 214, 322, 266], fill=(18, 18, 22, 255), outline=(218, 166, 56, 255), width=4)
    d.ellipse([198, 222, 236, 254], fill=(252, 248, 240, 255), outline=(24, 20, 18, 255), width=4)
    d.ellipse([210, 230, 226, 246], fill=(24, 20, 18, 255))
    d.polygon([(104, 480), (154, 368), (358, 368), (408, 480)], fill=(156, 28, 32, 255), outline=(36, 14, 14, 255), width=7)
    apply_weathering(im, "brown_planks_07", 0.36, 0.34).save(os.path.join(TEX_DIR, "face_pirate.png"))

    # Friendly Civilian decoy cutout (bright sky blue + raised open hands + white cross/peace badge)
    im, d = make_plaque((24, 108, 168, 255), (235, 245, 255, 255))
    d.ellipse([186, 86, 326, 226], fill=(242, 204, 168, 255), outline=(28, 42, 60, 255), width=7)
    d.ellipse([218, 138, 240, 160], fill=(24, 32, 46, 255))
    d.ellipse([272, 138, 294, 160], fill=(24, 32, 46, 255))
    d.arc([224, 154, 288, 202], start=15, end=165, fill=(24, 32, 46, 255), width=6)
    # Raised friendly hands
    d.ellipse([76, 156, 148, 246], fill=(242, 204, 168, 255), outline=(28, 42, 60, 255), width=6)
    d.ellipse([364, 156, 436, 246], fill=(242, 204, 168, 255), outline=(28, 42, 60, 255), width=6)
    d.rounded_rectangle([126, 240, 386, 474], radius=36, fill=(46, 164, 232, 255), outline=(22, 44, 68, 255), width=8)
    # Friendly white heart/shield badge
    d.ellipse([216, 312, 296, 392], fill=(248, 252, 255, 255), outline=(22, 72, 118, 255), width=6)
    d.rectangle([248, 328, 264, 376], fill=(42, 178, 114, 255))
    d.rectangle([232, 344, 280, 360], fill=(42, 178, 114, 255))
    apply_weathering(im, "brown_planks_07", 0.25, 0.26).save(os.path.join(TEX_DIR, "face_civilian.png"))

    # Range Mascot Bear cutout (warm vintage teddy bear with red bow-tie)
    im, d = make_plaque((118, 66, 34, 255), (242, 198, 92, 255))
    d.ellipse([118, 72, 206, 160], fill=(168, 108, 58, 255), outline=(54, 30, 14, 255), width=7)
    d.ellipse([306, 72, 394, 160], fill=(168, 108, 58, 255), outline=(54, 30, 14, 255), width=7)
    d.ellipse([142, 96, 182, 136], fill=(226, 178, 134, 255))
    d.ellipse([330, 96, 370, 136], fill=(226, 178, 134, 255))
    d.ellipse([148, 114, 364, 316], fill=(186, 122, 66, 255), outline=(54, 30, 14, 255), width=8)
    d.ellipse([202, 202, 310, 294], fill=(234, 196, 154, 255), outline=(88, 52, 26, 255), width=4)
    d.ellipse([236, 212, 276, 244], fill=(44, 24, 16, 255))
    d.ellipse([202, 174, 228, 200], fill=(28, 18, 14, 255))
    d.ellipse([284, 174, 310, 200], fill=(28, 18, 14, 255))
    # Body + bright red bow-tie
    d.ellipse([128, 304, 384, 492], fill=(174, 112, 58, 255), outline=(54, 30, 14, 255), width=8)
    d.polygon([(188, 306), (256, 336), (188, 366)], fill=(214, 36, 44, 255), outline=(64, 12, 16, 255), width=5)
    d.polygon([(324, 306), (256, 336), (324, 366)], fill=(214, 36, 44, 255), outline=(64, 12, 16, 255), width=5)
    d.ellipse([238, 318, 274, 354], fill=(238, 58, 62, 255), outline=(64, 12, 16, 255), width=4)
    apply_weathering(im, "brown_planks_07", 0.30, 0.30).save(os.path.join(TEX_DIR, "face_mascot.png"))


def make_composites():
    out_dir = os.path.join(ROOT_DIR, "artifacts", "art-previews")
    os.makedirs(out_dir, exist_ok=True)
    for aid in ("carnival", "saloon", "tactical", "haunted", "pirate", "holodeck"):
        base = Image.open(os.path.join(OUT_ASSETS, f"arena_{aid}_base.png")).convert("RGBA")
        mid = Image.open(os.path.join(OUT_ASSETS, f"arena_{aid}_mid.png")).convert("RGBA")
        fg = Image.open(os.path.join(OUT_ASSETS, f"arena_{aid}_fg.png")).convert("RGBA")
        comp = Image.alpha_composite(Image.alpha_composite(base, mid), fg)
        out_path = os.path.join(out_dir, f"comp_{aid}.png")
        comp.save(out_path)
        print(f"COMPOSITED: {out_path}")


if __name__ == "__main__":
    if "--composite" in sys.argv:
        make_composites()
    else:
        generate_decals()
