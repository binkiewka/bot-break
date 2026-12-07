import json
import os
from PIL import Image

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
ROOT_DIR = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
SPEC_PATH = os.path.join(SCRIPT_DIR, "tmp", "range_targets_384", "pack_specs.json")
OUT_ASSETS = os.path.join(ROOT_DIR, "web", "public", "assets")

FRAME_SIZE = 384


def main():
    with open(SPEC_PATH, "r") as f:
        specs = json.load(f)

    for name, info in specs.items():
        cols = info["cols"]
        rows = info["rows"]
        count = info["count"]
        frame_dir = info["frameDir"]

        sheet_w = cols * FRAME_SIZE
        sheet_h = rows * FRAME_SIZE
        assert sheet_w <= 2048 and sheet_h <= 2048, f"{name} exceeds 2048px atlas limit"

        atlas = Image.new("RGBA", (sheet_w, sheet_h), (0, 0, 0, 0))
        for idx in range(count):
            frame_path = os.path.join(frame_dir, f"frame_{idx:02d}.png")
            img = Image.open(frame_path).convert("RGBA")
            if img.size != (FRAME_SIZE, FRAME_SIZE):
                img = img.resize((FRAME_SIZE, FRAME_SIZE), Image.Resampling.LANCZOS)
            col = idx % cols
            row = idx // cols
            atlas.paste(img, (col * FRAME_SIZE, row * FRAME_SIZE))

        out_png = os.path.join(OUT_ASSETS, f"{name}_sheet.png")
        out_json = os.path.join(OUT_ASSETS, f"{name}_sheet.json")
        atlas.save(out_png, "PNG")
        with open(out_json, "w") as jf:
            json.dump(
                {
                    "frameWidth": FRAME_SIZE,
                    "frameHeight": FRAME_SIZE,
                    "cols": cols,
                    "rows": rows,
                    "animations": info["animations"],
                },
                jf,
                indent=2,
            )
        print(f"PACKED: {out_png} ({sheet_w}x{sheet_h}, {count} frames)")


if __name__ == "__main__":
    main()
