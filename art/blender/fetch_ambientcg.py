#!/usr/bin/env python3
"""Download and cache CC0 AmbientCG 2K PBR texture sets into ~/.cache/ambientcg
(the exact cache directory used by Blender's AmbientCG Material Importer extension).
"""
import os
import sys
import urllib.request
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

CACHE_DIR = Path.home() / ".cache" / "ambientcg"
RESOLUTION = "2K"
FMT = "JPG"

MATERIALS = [
    # Industrial / Depot / Tactical / Orbital / Holodeck
    "Concrete034",        # Raw weathered architectural concrete
    "Metal049A",          # Brushed industrial aluminum / titanium
    "Metal046B",          # Dark oxidized gunmetal steel
    "MetalPlates006",     # Seam-paneled sci-fi / aerospace metal bulkheads
    "Rust004",            # Heavy weathered cast iron / foundry metal
    "DiamondPlate008C",   # Treaded industrial steel / conveyor trim
    "Asphalt026C",        # Damp dark slate / cyber floor
    # Architectural Brick / Stone / Rock / Moss
    "Bricks075A",         # Sooty dark industrial & gothic brickwork
    "Rock035",            # Craggy dark coastal basalt rock
    "Moss002",            # Rich damp greenhouse / graveyard moss
    # Wood / Fabric / Cryo / Rubber
    "Wood066",            # Weathered saloon / ship timber planks
    "WoodFloor051",       # Aged varnished deck / carnival hardwood planks
    "Ice003",             # Crystalline frosted cryo ice
    "Fabric030",          # Coarse woven burlap / canvas cloth
    "Rubber004",          # Industrial textured conveyor rubber
]

UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"


def fetch_material(mat_name: str):
    extract_dir = CACHE_DIR / f"{mat_name}_{RESOLUTION}"
    if extract_dir.is_dir() and any(f.lower().endswith(f".{FMT.lower()}") for f in os.listdir(extract_dir)):
        return mat_name, "cached", len(os.listdir(extract_dir))

    extract_dir.mkdir(parents=True, exist_ok=True)
    zip_path = CACHE_DIR / f"{mat_name}_{RESOLUTION}.zip"
    url = f"https://ambientcg.com/get?file={mat_name}_{RESOLUTION}-{FMT}.zip"
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            data = resp.read()
        with open(zip_path, "wb") as f:
            f.write(data)
        with zipfile.ZipFile(zip_path, "r") as zf:
            zf.extractall(extract_dir)
        zip_path.unlink(missing_ok=True)
        files = os.listdir(extract_dir)
        return mat_name, "ok", len(files)
    except Exception as exc:
        zip_path.unlink(missing_ok=True)
        return mat_name, f"error: {exc}", 0


def main():
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(fetch_material, MATERIALS))
    failed = []
    for name, status, count in results:
        print(f"  {name:20s} -> {status} ({count} files)")
        if status.startswith("error"):
            failed.append(name)
    if failed:
        print(f"FAILED: {failed}", file=sys.stderr)
        sys.exit(1)
    print(f"ALL {len(results)} AMBIENTCG MATERIALS READY IN {CACHE_DIR}")


if __name__ == "__main__":
    main()
