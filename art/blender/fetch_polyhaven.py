#!/usr/bin/env python3
"""Download and cache CC0 PolyHaven HDRIs, PBR texture maps, and glTF 3D prop models."""
import json
import os
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
ROOT_DIR = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
PH_DIR = os.path.join(ROOT_DIR, "art", "polyhaven")
UA = "BotBreakAssetFetcher/1.0 (https://github.com/bot-break)"

HDRIS = [
    "clarens_night_02",
    "aarfontein_dusk",
    "aircraft_workshop_01",
    "courtyard_night",
    "blue_lagoon_night",
    "moon_lab",
]

TEXTURES = [
    "dark_wooden_planks",
    "brown_planks_07",
    "blue_painted_planks",
    "dark_paneled_wood",
    "castle_brick_07",
    "brick_moss_001",
    "anti_slip_concrete",
    "corrugated_iron_02",
    "hessian_230",
    "metal_plate_02",
    "blue_metal_plate",
    "metal_grate_rusty",
    "concrete_floor_worn_001",
    "concrete_floor_painted",
    "concrete_tiles_02",
    "dark_brick_wall",
    "asphalt_snow",
]

MODELS = [
    "wine_barrel_01",
    "cannon_01",
    "treasure_chest",
    "Lantern_01",
    "brass_candleholders",
    "brass_goblets",
    "ammo_box",
    "old_military_crate",
    "old_tyre",
    "cement_bag",
    "dead_tree_trunk_02",
    "coast_rocks_01",
    "wine_bottles_01",
    "Barrel_01",
    "Barrel_02",
    "cardboard_box_01",
    "plastic_crate_01",
    "plastic_crate_02",
    "WetFloorSign_01",
    "korean_fire_extinguisher_01",
    "utility_box_01",
    "power_box_01",
    "metal_tool_chest",
    "potted_plant_01",
    "potted_plant_02",
    "potted_plant_04",
    "fern_02",
]


def fetch_json(url: str):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=20) as resp:
        return json.loads(resp.read().decode("utf-8"))


def download_file(url: str, dest: str) -> bool:
    if os.path.exists(dest) and os.path.getsize(dest) > 0:
        return True
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=45) as resp:
        data = resp.read()
    tmp = dest + ".part"
    with open(tmp, "wb") as f:
        f.write(data)
    os.replace(tmp, dest)
    return True


def fetch_hdri(asset_id: str) -> str:
    data = fetch_json(f"https://api.polyhaven.com/files/{asset_id}")
    hdri = data.get("hdri", {})
    for res in ("2k", "1k"):
        if res in hdri:
            fmt = "exr" if "exr" in hdri[res] else next(iter(hdri[res].keys()))
            url = hdri[res][fmt]["url"]
            dest = os.path.join(PH_DIR, "hdris", f"{asset_id}.{fmt}")
            download_file(url, dest)
            return f"HDRI OK: {asset_id} ({res}.{fmt})"
    raise RuntimeError(f"No hdri entry for {asset_id}")


def fetch_texture(asset_id: str) -> str:
    data = fetch_json(f"https://api.polyhaven.com/files/{asset_id}")
    tdir = os.path.join(PH_DIR, "textures", asset_id)
    got = []
    # Map standard channels to canonical filenames: diff, nor_gl, rough
    channel_candidates = [
        ("diff", ("Diffuse", "diff", "col")),
        ("nor_gl", ("nor_gl", "Normal", "nor")),
        ("rough", ("Rough", "rough", "arm")),
    ]
    for out_key, names in channel_candidates:
        found = None
        for cname in names:
            if cname in data and isinstance(data[cname], dict):
                found = data[cname]
                break
        if not found:
            continue
        for res in ("1k", "2k"):
            if res in found and isinstance(found[res], dict):
                fmt = "jpg" if "jpg" in found[res] else ("png" if "png" in found[res] else next(iter(found[res].keys())))
                url = found[res][fmt]["url"]
                dest = os.path.join(tdir, f"{out_key}.{fmt}")
                download_file(url, dest)
                got.append(f"{out_key}.{fmt}")
                break
    return f"TEX OK: {asset_id} -> {', '.join(got)}"


def fetch_model(asset_id: str) -> str:
    data = fetch_json(f"https://api.polyhaven.com/files/{asset_id}")
    gltf_block = data.get("gltf", {})
    mdir = os.path.join(PH_DIR, "models", asset_id)
    for res in ("1k", "2k"):
        if res in gltf_block and "gltf" in gltf_block[res]:
            entry = gltf_block[res]["gltf"]
            main_url = entry["url"]
            main_name = os.path.basename(main_url)
            download_file(main_url, os.path.join(mdir, main_name))
            inc = entry.get("include", {})
            for rel_path, info in inc.items():
                download_file(info["url"], os.path.join(mdir, rel_path))
            # Save manifest pointing to exact gltf filename
            with open(os.path.join(mdir, "meta.json"), "w", encoding="utf-8") as f:
                json.dump({"gltf": main_name, "res": res}, f)
            return f"MODEL OK: {asset_id} ({res}, {1 + len(inc)} files)"
    raise RuntimeError(f"No gltf entry for {asset_id}")


def main():
    os.makedirs(PH_DIR, exist_ok=True)
    tasks = []
    with ThreadPoolExecutor(max_workers=6) as pool:
        for h in HDRIS:
            tasks.append(pool.submit(fetch_hdri, h))
        for t in TEXTURES:
            tasks.append(pool.submit(fetch_texture, t))
        for m in MODELS:
            tasks.append(pool.submit(fetch_model, m))
        errors = []
        for fut in tasks:
            try:
                print(fut.result(), flush=True)
            except Exception as exc:
                errors.append(str(exc))
                print(f"ERROR: {exc}", file=sys.stderr, flush=True)
    if errors:
        print(f"COMPLETED WITH {len(errors)} ERRORS", file=sys.stderr)
        sys.exit(1)
    print("ALL_POLYHAVEN_ASSETS_READY")


if __name__ == "__main__":
    main()
