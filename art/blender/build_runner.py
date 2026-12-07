import json
import math
import os
import sys
import bpy
from mathutils import Euler, Vector

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
ROOT_DIR = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
BLEND_DIR = os.path.join(SCRIPT_DIR, "blend")
TMP_DIR = os.path.join(SCRIPT_DIR, "tmp", "runner_frames")
OUT_ASSETS = os.path.join(ROOT_DIR, "web", "public", "assets")

os.makedirs(BLEND_DIR, exist_ok=True)
os.makedirs(TMP_DIR, exist_ok=True)
os.makedirs(OUT_ASSETS, exist_ok=True)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_principled(
    name,
    base_color,
    metallic=0.0,
    roughness=0.35,
    coat_weight=0.0,
    coat_roughness=0.08,
    emission_color=(0.0, 0.0, 0.0, 1.0),
    emission_strength=0.0,
):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = base_color
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Coat Weight"].default_value = coat_weight
    bsdf.inputs["Coat Roughness"].default_value = coat_roughness
    bsdf.inputs["Emission Color"].default_value = emission_color
    bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def add_box(name, size, location, mat, bevel=0.04, parent=None, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=location, rotation=rot)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = (size[0], size[1], size[2])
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


def add_cyl(name, radius, depth, location, rot, mat, segments=24, bevel=0.015, parent=None):
    bpy.ops.mesh.primitive_cylinder_add(
        vertices=segments, radius=radius, depth=depth, location=location, rotation=rot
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


def add_sphere(name, radius, location, scale, mat, parent=None):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=24, ring_count=16, radius=radius, location=location)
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


def build_receipt_ribbon(mat_paper, mat_ink, parent):
    """Creates a multi-segment ribbon mesh with wavy curl that unfolds during recall."""
    mesh = bpy.data.meshes.new("ReceiptRibbonMesh")
    obj = bpy.data.objects.new("ReceiptRibbon", mesh)
    bpy.context.scene.collection.objects.link(obj)
    obj.parent = parent

    segs = 18
    width = 0.42
    total_h = 1.65
    verts = []
    faces = []
    for i in range(segs + 1):
        t = i / segs
        z = t * total_h
        y = math.sin(t * math.pi * 3.0) * 0.08 * t
        x_off = math.sin(t * math.pi * 2.2) * 0.04 * t
        verts.append((-width * 0.5 + x_off, y, z))
        verts.append((width * 0.5 + x_off, y, z))
    for i in range(segs):
        a = i * 2
        b = a + 1
        c = a + 3
        d = a + 2
        faces.append((a, b, c, d))

    mesh.from_pydata(verts, [], faces)
    mesh.update()
    obj.data.materials.append(mat_paper)

    solid = obj.modifiers.new("Solidify", "SOLIDIFY")
    solid.thickness = 0.012

    # Add a few dark ink barcode stripes parented to the ribbon
    for idx, frac in enumerate([0.22, 0.42, 0.62, 0.80, 0.91]):
        z = frac * total_h
        y = math.sin(frac * math.pi * 3.0) * 0.08 * frac
        x_off = math.sin(frac * math.pi * 2.2) * 0.04 * frac
        stripe_w = 0.28 if idx % 2 == 0 else 0.19
        add_box(
            f"ReceiptLine_{idx}",
            (stripe_w, 0.024, 0.045),
            (x_off, y, z),
            mat_ink,
            bevel=0.0,
            parent=obj,
        )

    return obj


def build_runner():
    clear_scene()
    scene = bpy.context.scene

    # Materials
    mat_orange = make_principled(
        "RunnerOrange",
        (0.95, 0.27, 0.05, 1.0),
        metallic=0.05,
        roughness=0.16,
        coat_weight=0.45,
        coat_roughness=0.05,
    )
    mat_dark_metal = make_principled(
        "DarkChassis",
        (0.05, 0.08, 0.14, 1.0),
        metallic=0.65,
        roughness=0.30,
        coat_weight=0.2,
    )
    mat_steel = make_principled(
        "BrushedSteel",
        (0.74, 0.78, 0.84, 1.0),
        metallic=0.92,
        roughness=0.20,
    )
    mat_rubber = make_principled(
        "WheelRubber",
        (0.035, 0.04, 0.055, 1.0),
        metallic=0.0,
        roughness=0.68,
    )
    mat_visor = make_principled(
        "VisorGlass",
        (0.015, 0.025, 0.05, 1.0),
        metallic=0.1,
        roughness=0.06,
        coat_weight=0.7,
        coat_roughness=0.03,
    )
    mat_eye_cyan = make_principled(
        "EyeCyan",
        (0.2, 0.95, 1.0, 1.0),
        roughness=0.1,
        emission_color=(0.15, 0.92, 1.0, 1.0),
        emission_strength=4.5,
    )
    mat_eye_dizzy = make_principled(
        "EyeDizzy",
        (1.0, 0.35, 0.15, 1.0),
        roughness=0.1,
        emission_color=(1.0, 0.42, 0.1, 1.0),
        emission_strength=4.5,
    )
    mat_cardboard = make_principled(
        "CardboardParcel",
        (0.76, 0.56, 0.32, 1.0),
        metallic=0.0,
        roughness=0.72,
    )
    mat_tape = make_principled(
        "PackingTape",
        (0.88, 0.78, 0.55, 1.0),
        metallic=0.0,
        roughness=0.28,
    )
    mat_sticker = make_principled(
        "ReturnSticker",
        (0.95, 0.25, 0.12, 1.0),
        roughness=0.35,
        emission_color=(0.95, 0.25, 0.12, 1.0),
        emission_strength=0.3,
    )
    mat_paper = make_principled(
        "ReceiptPaper",
        (0.97, 0.96, 0.92, 1.0),
        roughness=0.55,
        emission_color=(0.97, 0.96, 0.92, 1.0),
        emission_strength=0.18,
    )
    mat_ink = make_principled(
        "ReceiptInk",
        (0.07, 0.09, 0.15, 1.0),
        roughness=0.6,
    )

    # Root empty at bot wheel contact center (z=0 is ground)
    root = bpy.data.objects.new("RunnerRoot", None)
    scene.collection.objects.link(root)

    body = bpy.data.objects.new("BodyPivot", None)
    scene.collection.objects.link(body)
    body.parent = root
    body.location = (0.0, 0.0, 0.72)

    # Main chunky orange chassis
    add_box("Chassis", (0.96, 0.86, 0.84), (0.0, 0.0, 0.0), mat_orange, bevel=0.14, parent=body)
    # Dark lower bumper skirt
    add_box("BumperSkirt", (1.02, 0.92, 0.18), (0.0, 0.0, -0.34), mat_dark_metal, bevel=0.04, parent=body)
    # Top steel collar & receipt printer hatch
    add_box("TopCollar", (0.64, 0.56, 0.10), (0.0, 0.0, 0.43), mat_steel, bevel=0.02, parent=body)

    hatch = bpy.data.objects.new("HatchPivot", None)
    scene.collection.objects.link(hatch)
    hatch.parent = body
    hatch.location = (-0.22, 0.0, 0.48)
    add_box("HatchLid", (0.44, 0.44, 0.06), (0.22, 0.0, 0.02), mat_dark_metal, bevel=0.015, parent=hatch)

    # Antenna on top-back
    ant_pivot = bpy.data.objects.new("AntennaPivot", None)
    scene.collection.objects.link(ant_pivot)
    ant_pivot.parent = body
    ant_pivot.location = (-0.28, 0.22, 0.46)
    add_cyl("AntennaStem", 0.025, 0.34, (0.0, 0.0, 0.17), (0, 0, 0), mat_steel, segments=12, bevel=0.0, parent=ant_pivot)
    add_sphere("AntennaTip", 0.065, (0.0, 0.0, 0.36), (1, 1, 1), mat_eye_cyan, parent=ant_pivot)

    # Front visor (+X is forward/facing right in hero sprite!)
    add_box("Visor", (0.14, 0.72, 0.38), (0.45, 0.0, 0.10), mat_visor, bevel=0.05, parent=body)

    # Happy LED eyes (facing +X)
    happy_eyes = bpy.data.objects.new("HappyEyes", None)
    scene.collection.objects.link(happy_eyes)
    happy_eyes.parent = body
    add_sphere("EyeL", 0.095, (0.52, -0.17, 0.11), (0.45, 0.88, 1.15), mat_eye_cyan, parent=happy_eyes)
    add_sphere("EyeR", 0.095, (0.52, 0.17, 0.11), (0.45, 0.88, 1.15), mat_eye_cyan, parent=happy_eyes)

    # Dizzy X_X LED eyes for recall
    dizzy_eyes = bpy.data.objects.new("DizzyEyes", None)
    scene.collection.objects.link(dizzy_eyes)
    dizzy_eyes.parent = body
    for side_idx, y_pos in enumerate([-0.17, 0.17]):
        add_box(f"DizzyA_{side_idx}", (0.04, 0.18, 0.045), (0.525, y_pos, 0.11), mat_eye_dizzy, bevel=0.008, parent=dizzy_eyes, rot=(math.radians(45), 0, 0))
        add_box(f"DizzyB_{side_idx}", (0.04, 0.18, 0.045), (0.525, y_pos, 0.11), mat_eye_dizzy, bevel=0.008, parent=dizzy_eyes, rot=(math.radians(-45), 0, 0))

    # Stubby arms + held cardboard parcel in front (+X)
    arms_pivot = bpy.data.objects.new("ArmsPivot", None)
    scene.collection.objects.link(arms_pivot)
    arms_pivot.parent = body
    arms_pivot.location = (0.28, 0.0, -0.14)

    for y_side in [-0.46, 0.46]:
        add_cyl(f"Arm_{y_side}", 0.07, 0.44, (0.22, y_side * 0.92, 0.0), (0, math.radians(90), 0), mat_steel, segments=16, bevel=0.015, parent=arms_pivot)
        add_box(f"Claw_{y_side}", (0.14, 0.09, 0.14), (0.46, y_side * 0.82, 0.0), mat_dark_metal, bevel=0.02, parent=arms_pivot)

    parcel = add_box("HeldParcel", (0.44, 0.56, 0.42), (0.64, 0.0, 0.03), mat_cardboard, bevel=0.025, parent=arms_pivot)
    add_box("ParcelTape", (0.45, 0.12, 0.43), (0.64, 0.0, 0.03), mat_tape, bevel=0.005, parent=arms_pivot)
    add_box("ParcelSticker", (0.02, 0.22, 0.14), (0.865, -0.12, 0.08), mat_sticker, bevel=0.004, parent=arms_pivot)

    # Receipt ribbon inside top hatch
    receipt_pivot = bpy.data.objects.new("ReceiptPivot", None)
    scene.collection.objects.link(receipt_pivot)
    receipt_pivot.parent = body
    receipt_pivot.location = (0.02, 0.0, 0.45)
    receipt = build_receipt_ribbon(mat_paper, mat_ink, receipt_pivot)

    # Two chunky wheels with visible tread lugs so wheel spin is crisp
    wheels = []
    for side_idx, y_pos in enumerate([-0.55, 0.55]):
        w_pivot = bpy.data.objects.new(f"WheelPivot_{side_idx}", None)
        scene.collection.objects.link(w_pivot)
        w_pivot.parent = root
        w_pivot.location = (0.0, y_pos, 0.34)
        wheels.append(w_pivot)

        add_cyl(f"Tire_{side_idx}", 0.34, 0.24, (0, 0, 0), (math.radians(90), 0, 0), mat_rubber, segments=24, bevel=0.03, parent=w_pivot)
        add_cyl(f"Hub_{side_idx}", 0.19, 0.26, (0, 0, 0), (math.radians(90), 0, 0), mat_steel, segments=18, bevel=0.015, parent=w_pivot)
        add_cyl(f"HubCap_{side_idx}", 0.09, 0.28, (0, 0, 0), (math.radians(90), 0, 0), mat_orange, segments=14, bevel=0.01, parent=w_pivot)
        # 6 tread lugs around circumference
        for k in range(6):
            ang = k * (math.pi / 3.0)
            lx = math.cos(ang) * 0.335
            lz = math.sin(ang) * 0.335
            add_box(
                f"Lug_{side_idx}_{k}",
                (0.06, 0.22, 0.08),
                (lx, 0.0, lz),
                mat_dark_metal,
                bevel=0.01,
                parent=w_pivot,
                rot=(0.0, -ang, 0.0),
            )

    # Camera: slight 3/4 view looking from -Y/+X slightly above so robot reads with lush 3D volume
    cam_data = bpy.data.cameras.new("SpriteCam")
    cam_data.type = "PERSP"
    cam_data.lens = 75.0
    cam_data.sensor_width = 36.0
    cam_obj = bpy.data.objects.new("SpriteCam", cam_data)
    scene.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    cam_pos = Vector((1.75, -5.6, 1.95))
    target = Vector((0.20, 0.0, 0.92))
    cam_obj.location = cam_pos
    direction = target - cam_pos
    cam_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()

    # Studio 3-point lighting
    def add_area_light(name, loc, target_pt, energy, size, color=(1, 1, 1)):
        ld = bpy.data.lights.new(name=name, type="AREA")
        ld.energy = energy
        ld.size = size
        ld.color = color
        lo = bpy.data.objects.new(name, ld)
        scene.collection.objects.link(lo)
        lo.location = loc
        lo.rotation_euler = (Vector(target_pt) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
        return lo

    add_area_light("KeyLight", (3.2, -4.5, 4.6), (0.2, 0, 0.8), energy=420.0, size=2.6, color=(1.0, 0.97, 0.94))
    add_area_light("FillLight", (-3.5, -3.5, 2.2), (0.1, 0, 0.8), energy=150.0, size=3.2, color=(0.70, 0.86, 1.0))
    add_area_light("RimLight", (-1.8, 3.8, 3.4), (0.2, 0, 0.9), energy=280.0, size=2.2, color=(0.55, 0.88, 1.0))

    # World dark ambient bounce
    world = bpy.data.worlds.new("SpriteWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    bg.inputs["Color"].default_value = (0.04, 0.07, 0.14, 1.0)
    bg.inputs["Strength"].default_value = 0.65

    # Cycles settings for crisp transparent sprite bakes
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 48
    scene.cycles.use_denoising = True
    scene.render.film_transparent = True
    scene.render.resolution_x = 256
    scene.render.resolution_y = 256
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.view_settings.view_transform = "AgX"

    # Save editable blend in clean resting state
    happy_eyes.hide_render = False
    dizzy_eyes.hide_render = True
    receipt_pivot.scale = (1.0, 1.0, 0.01)
    receipt_pivot.hide_render = True
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(BLEND_DIR, "runner_bot.blend"))

    frame_paths = []

    # 8 travel frames (0..7)
    for i in range(8):
        phase = (i / 8.0) * math.pi * 2.0
        for w in wheels:
            w.rotation_euler = (0.0, phase, 0.0)
        body.location = (0.0, 0.0, 0.72 + abs(math.sin(phase)) * 0.07)
        body.rotation_euler = (0.0, math.radians(6.0 + math.sin(phase) * 3.5), 0.0)
        arms_pivot.rotation_euler = (0.0, math.sin(phase * 2.0) * 0.08, 0.0)
        ant_pivot.rotation_euler = (0.0, -0.15 + math.sin(phase) * 0.18, 0.0)
        hatch.rotation_euler = (0.0, 0.0, 0.0)
        happy_eyes.hide_render = False
        dizzy_eyes.hide_render = True
        receipt_pivot.hide_render = True

        fpath = os.path.join(TMP_DIR, f"frame_{i:02d}.png")
        scene.render.filepath = fpath
        bpy.ops.render.render(write_still=True)
        frame_paths.append(fpath)

    # 10 recall frames (8..17): hatch pops open, receipt spools up, body folds/squashes
    for j in range(10):
        t = j / 9.0
        happy_eyes.hide_render = True
        dizzy_eyes.hide_render = False
        receipt_pivot.hide_render = False

        # Hatch swings open quickly
        hatch_angle = math.radians(-115.0 * min(1.0, t * 3.0))
        hatch.rotation_euler = (0.0, hatch_angle, 0.0)

        # Receipt shoots up and flutters
        z_scale = max(0.05, min(1.0, t * 1.4))
        receipt_pivot.scale = (1.0, 1.0, z_scale)
        receipt_pivot.rotation_euler = (
            math.sin(t * math.pi * 4.0) * 0.12,
            math.cos(t * math.pi * 3.0) * 0.10,
            0.0,
        )

        # Body squashes/folds down & spins slightly as it's boxed/recalled
        squash = 1.0 - 0.35 * max(0.0, t - 0.35) / 0.65
        body.scale = (1.0 + (1.0 - squash) * 0.25, 1.0 + (1.0 - squash) * 0.25, squash)
        body.location = (0.0, 0.0, 0.72 - (1.0 - squash) * 0.25)
        body.rotation_euler = (0.0, math.radians(-10.0 * math.sin(t * math.pi)), math.radians(t * 24.0))
        arms_pivot.rotation_euler = (0.0, math.radians(-28.0 * min(1.0, t * 2.0)), 0.0)
        ant_pivot.rotation_euler = (0.0, 0.35 * math.sin(t * math.pi * 5.0), 0.0)

        idx = 8 + j
        fpath = os.path.join(TMP_DIR, f"frame_{idx:02d}.png")
        scene.render.filepath = fpath
        bpy.ops.render.render(write_still=True)
        frame_paths.append(fpath)

    print("RUNNER_FRAMES_RENDERED:", len(frame_paths))


if __name__ == "__main__":
    build_runner()
