import json
import math
import os
import bpy
from mathutils import Vector

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
ROOT_DIR = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
BLEND_DIR = os.path.join(SCRIPT_DIR, "blend")
TMP_DIR = os.path.join(SCRIPT_DIR, "tmp", "boosters_384")
OUT_ASSETS = os.path.join(ROOT_DIR, "web", "public", "assets")

os.makedirs(BLEND_DIR, exist_ok=True)
os.makedirs(TMP_DIR, exist_ok=True)
os.makedirs(OUT_ASSETS, exist_ok=True)

FRAME_SIZE = 384


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def set_tree_hidden(obj, hidden):
    obj.hide_render = hidden
    for ch in obj.children_recursive:
        ch.hide_render = hidden


def enable_optix_gpu(scene):
    prefs = bpy.context.preferences.addons["cycles"].preferences
    for dev_type in ("OPTIX", "CUDA"):
        try:
            prefs.compute_device_type = dev_type
            prefs.refresh_devices()
            devs = [d for d in prefs.devices if d.type == dev_type]
            if devs:
                for d in prefs.devices:
                    d.use = (d.type == dev_type)
                scene.cycles.device = "GPU"
                if dev_type == "OPTIX":
                    scene.cycles.denoiser = "OPTIX"
                print(f"CYCLES_DEVICE_ACTIVE: {dev_type} ({devs[0].name})")
                return
        except Exception:
            pass
    scene.cycles.device = "CPU"


def setup_studio(scene, cam_pos=(0.0, -5.6, 1.45), target=(0.0, 0.0, 0.90), lens=64.0):
    cam_data = bpy.data.cameras.new("PickupCam")
    cam_data.type = "PERSP"
    cam_data.lens = lens
    cam_data.sensor_width = 36.0
    cam_obj = bpy.data.objects.new("PickupCam", cam_data)
    scene.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    cam_obj.location = Vector(cam_pos)
    cam_obj.rotation_euler = (Vector(target) - Vector(cam_pos)).to_track_quat("-Z", "Y").to_euler()

    def add_area(name, loc, tgt, energy, size, color=(1, 1, 1)):
        ld = bpy.data.lights.new(name=name, type="AREA")
        ld.energy = energy
        ld.size = size
        ld.color = color
        lo = bpy.data.objects.new(name, ld)
        scene.collection.objects.link(lo)
        lo.location = loc
        lo.rotation_euler = (Vector(tgt) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
        return lo

    add_area("KeyLight", (2.8, -4.4, 4.4), (0, 0, 0.9), 480.0, 2.4, (1.0, 0.98, 0.95))
    add_area("FillLight", (-3.2, -3.5, 2.0), (0, 0, 0.8), 210.0, 2.8, (0.76, 0.90, 1.0))
    add_area("RimLight", (0.0, 3.8, 3.6), (0, 0, 0.9), 380.0, 2.2, (0.75, 0.94, 1.0))

    world = bpy.data.worlds.new("PickupWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    bg.inputs["Color"].default_value = (0.04, 0.07, 0.14, 1.0)
    bg.inputs["Strength"].default_value = 0.80

    scene.render.engine = "CYCLES"
    enable_optix_gpu(scene)
    scene.cycles.samples = 96
    scene.cycles.use_denoising = True
    scene.cycles.pixel_filter_type = "BLACKMAN_HARRIS"
    scene.cycles.filter_width = 1.05
    scene.render.film_transparent = True
    scene.render.resolution_x = FRAME_SIZE
    scene.render.resolution_y = FRAME_SIZE
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.view_settings.view_transform = "AgX"


def make_mat(
    name,
    base_color,
    metallic=0.0,
    roughness=0.25,
    coat_weight=0.3,
    emission_color=(0.0, 0.0, 0.0, 1.0),
    emission_strength=0.0,
):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = base_color
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Coat Weight"].default_value = coat_weight
    bsdf.inputs["Emission Color"].default_value = emission_color
    bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def add_box(name, size, loc, mat, bevel=0.04, parent=None, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc, rotation=rot)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if bevel > 0:
        mod = obj.modifiers.new("Bevel", "BEVEL")
        mod.width = bevel
        mod.segments = 3
    obj.data.materials.append(mat)
    for p in obj.data.polygons:
        p.use_smooth = True
    if parent:
        obj.parent = parent
    return obj


def add_cyl(name, radius, depth, loc, rot, mat, segments=28, bevel=0.015, parent=None):
    bpy.ops.mesh.primitive_cylinder_add(
        vertices=segments, radius=radius, depth=depth, location=loc, rotation=rot
    )
    obj = bpy.context.active_object
    obj.name = name
    if bevel > 0:
        mod = obj.modifiers.new("Bevel", "BEVEL")
        mod.width = bevel
        mod.segments = 2
    obj.data.materials.append(mat)
    for p in obj.data.polygons:
        p.use_smooth = True
    if parent:
        obj.parent = parent
    return obj


def add_torus(name, maj_r, min_r, loc, rot, mat, parent=None):
    bpy.ops.mesh.primitive_torus_add(
        major_radius=maj_r, minor_radius=min_r, major_segments=36, minor_segments=14, location=loc, rotation=rot
    )
    obj = bpy.context.active_object
    obj.name = name
    obj.data.materials.append(mat)
    for p in obj.data.polygons:
        p.use_smooth = True
    if parent:
        obj.parent = parent
    return obj


def add_sphere(name, radius, loc, scale, mat, parent=None):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=24, ring_count=16, radius=radius, location=loc)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = scale
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    obj.data.materials.append(mat)
    for p in obj.data.polygons:
        p.use_smooth = True
    if parent:
        obj.parent = parent
    return obj


def add_cone(name, r1, r2, depth, loc, rot, mat, segments=16, parent=None):
    bpy.ops.mesh.primitive_cone_add(
        vertices=segments, radius1=r1, radius2=r2, depth=depth, location=loc, rotation=rot
    )
    obj = bpy.context.active_object
    obj.name = name
    obj.data.materials.append(mat)
    for p in obj.data.polygons:
        p.use_smooth = True
    if parent:
        obj.parent = parent
    return obj


def render_pickup_spin_and_pop(scene, root, halo, out_dir):
    # 0..5: steady 360-degree showcase spin + gentle float
    for i in range(6):
        t = i / 6.0
        root.location = (0, 0, 0.06 * math.sin(t * math.pi * 2.0))
        root.rotation_euler = (0, 0, t * math.pi * 2.0)
        root.scale = (1.0, 1.0, 1.0)
        if halo is not None:
            halo.rotation_euler = (math.radians(15), math.radians(15), -t * math.pi * 2.0)
        scene.render.filepath = os.path.join(out_dir, f"frame_{i:02d}.png")
        bpy.ops.render.render(write_still=True)

    # 6..11: crisp burst expand & ascend fade
    for j in range(6):
        t = j / 5.0
        s = 1.0 + t * 0.55
        root.location = (0, 0, 0.35 * t)
        root.rotation_euler = (0, 0, t * math.pi * 2.5)
        root.scale = (s, s, s)
        if halo is not None:
            halo.rotation_euler = (0, 0, t * math.pi * 4.0)
        scene.render.filepath = os.path.join(out_dir, f"frame_{6 + j:02d}.png")
        bpy.ops.render.render(write_still=True)

    return out_dir, {
        "cols": 5,
        "rows": 3,
        "count": 12,
        "animations": {
            "travel": {"start": 0, "count": 6, "fps": 12, "loop": True},
            "recall": {"start": 6, "count": 6, "fps": 14, "loop": False},
        },
    }


def build_double_pickup():
    clear_scene()
    scene = bpy.context.scene
    setup_studio(scene)

    mat_gold = make_mat("StarGold", (1.0, 0.78, 0.12, 1.0), metallic=0.92, roughness=0.14, emission_color=(1.0, 0.74, 0.08, 1.0), emission_strength=1.2)
    mat_ring = make_mat("StarRing", (1.0, 0.90, 0.35, 1.0), emission_color=(1.0, 0.85, 0.25, 1.0), emission_strength=3.6)

    root = bpy.data.objects.new("DoubleRoot", None)
    scene.collection.objects.link(root)

    # Bold 8-ray golden star emblem
    add_sphere("StarHub", 0.36, (0, 0, 0.90), (0.85, 0.45, 0.85), mat_gold, root)
    for k in range(5):
        ang = (k / 5.0) * math.pi * 2.0
        add_cone(
            f"Ray_{k}",
            0.22,
            0.02,
            0.55,
            (math.sin(ang) * 0.44, 0, 0.90 + math.cos(ang) * 0.44),
            (0, ang, 0),
            mat_gold,
            8,
            root,
        )
    halo = add_torus("GoldGyro", 0.74, 0.055, (0, 0, 0.90), (math.radians(78), 0, 0), mat_ring, root)

    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(BLEND_DIR, "boost_double_pickup.blend"))
    out_dir = os.path.join(TMP_DIR, "boost_double")
    os.makedirs(out_dir, exist_ok=True)
    return render_pickup_spin_and_pop(scene, root, halo, out_dir)


def build_magnet_pickup():
    clear_scene()
    scene = bpy.context.scene
    setup_studio(scene)

    mat_red = make_mat("MagRed", (0.94, 0.16, 0.18, 1.0), metallic=0.35, roughness=0.18)
    mat_silver = make_mat("MagTip", (0.88, 0.92, 0.98, 1.0), metallic=0.95, roughness=0.12)
    mat_cyan = make_mat("MagField", (0.12, 0.92, 1.0, 1.0), emission_color=(0.12, 0.92, 1.0, 1.0), emission_strength=4.2)

    root = bpy.data.objects.new("MagnetRoot", None)
    scene.collection.objects.link(root)

    # Classic bold U-magnet
    add_box("ArmL", (0.24, 0.24, 0.72), (-0.34, 0, 0.98), mat_red, 0.05, root)
    add_box("ArmR", (0.24, 0.24, 0.72), (0.34, 0, 0.98), mat_red, 0.05, root)
    add_box("Bridge", (0.92, 0.24, 0.26), (0, 0, 0.56), mat_red, 0.06, root)
    add_box("TipL", (0.26, 0.26, 0.22), (-0.34, 0, 1.38), mat_silver, 0.03, root)
    add_box("TipR", (0.26, 0.26, 0.22), (0.34, 0, 1.38), mat_silver, 0.03, root)
    halo = add_torus("MagHalo", 0.76, 0.045, (0, 0, 0.94), (math.radians(72), 0, 0), mat_cyan, root)

    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(BLEND_DIR, "boost_magnet_pickup.blend"))
    out_dir = os.path.join(TMP_DIR, "boost_magnet")
    os.makedirs(out_dir, exist_ok=True)
    return render_pickup_spin_and_pop(scene, root, halo, out_dir)


def build_freeze_pickup():
    clear_scene()
    scene = bpy.context.scene
    setup_studio(scene)

    mat_ice = make_mat("CryoCore", (0.18, 0.90, 1.0, 1.0), metallic=0.1, roughness=0.08, emission_color=(0.18, 0.90, 1.0, 1.0), emission_strength=2.8)
    mat_silver = make_mat("CryoFrame", (0.86, 0.93, 1.0, 1.0), metallic=0.92, roughness=0.14)

    root = bpy.data.objects.new("FreezeRoot", None)
    scene.collection.objects.link(root)

    # Crisp 6-spoke crystal snowflake star + silver gyro
    add_sphere("IceCore", 0.26, (0, 0, 0.90), (1, 0.65, 1), mat_ice, root)
    for k in range(3):
        ang = k * (math.pi / 3.0)
        add_box(f"CrystalBar_{k}", (0.14, 0.14, 1.18), (0, 0, 0.90), mat_ice, 0.03, root, (0, ang, 0))
    halo = add_torus("IceGyro", 0.76, 0.05, (0, 0, 0.90), (math.radians(78), 0, 0), mat_silver, root)

    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(BLEND_DIR, "boost_freeze_pickup.blend"))
    out_dir = os.path.join(TMP_DIR, "boost_freeze")
    os.makedirs(out_dir, exist_ok=True)
    return render_pickup_spin_and_pop(scene, root, halo, out_dir)


def build_mystery_pickup():
    clear_scene()
    scene = bpy.context.scene
    setup_studio(scene)

    mat_violet = make_mat("MysteryCube", (0.58, 0.18, 0.96, 1.0), metallic=0.25, roughness=0.18, coat_weight=0.7)
    mat_gold = make_mat("MysteryQ", (1.0, 0.84, 0.12, 1.0), emission_color=(1.0, 0.82, 0.10, 1.0), emission_strength=3.6)
    mat_pink = make_mat("MysteryHalo", (1.0, 0.22, 0.68, 1.0), emission_color=(1.0, 0.22, 0.68, 1.0), emission_strength=3.2)

    root = bpy.data.objects.new("MysteryRoot", None)
    scene.collection.objects.link(root)

    add_box("CubeCore", (0.78, 0.78, 0.78), (0, 0, 0.90), mat_violet, 0.09, root, (math.radians(18), math.radians(16), 0))
    # Glowing gold '?' question dot + hook on front/back faces
    for sy in (-0.42, 0.42):
        add_sphere(f"QDot_{sy}", 0.085, (0, sy, 0.66), (1, 0.6, 1), mat_gold, root)
        add_box(f"QStem_{sy}", (0.11, 0.08, 0.14), (0, sy, 0.84), mat_gold, 0.02, root)
        add_box(f"QHook_{sy}", (0.28, 0.08, 0.11), (0.04, sy, 1.02), mat_gold, 0.02, root)
    halo = add_torus("MysteryRing", 0.78, 0.05, (0, 0, 0.90), (math.radians(74), 0, 0), mat_pink, root)

    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(BLEND_DIR, "mystery_box_pickup.blend"))
    out_dir = os.path.join(TMP_DIR, "mystery_box")
    os.makedirs(out_dir, exist_ok=True)
    return render_pickup_spin_and_pop(scene, root, halo, out_dir)


def main():
    specs = {
        "boost_double": build_double_pickup(),
        "boost_magnet": build_magnet_pickup(),
        "boost_freeze": build_freeze_pickup(),
        "mystery_box": build_mystery_pickup(),
    }
    manifest_info = {}
    for name, (frame_dir, cfg) in specs.items():
        manifest_info[name] = {"frameDir": frame_dir, **cfg}
    with open(os.path.join(TMP_DIR, "pack_specs.json"), "w") as f:
        json.dump(manifest_info, f, indent=2)
    print("ALL_4_BOOSTERS_OPTIX_COMPLETE")


if __name__ == "__main__":
    main()
