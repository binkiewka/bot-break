import json
import math
import os
import bpy
from mathutils import Vector

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
ROOT_DIR = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
BLEND_DIR = os.path.join(SCRIPT_DIR, "blend")
TMP_DIR = os.path.join(SCRIPT_DIR, "tmp", "bots_384")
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


def setup_studio(scene, cam_pos=(1.9, -5.8, 2.05), target=(0.18, 0.0, 0.95), lens=72.0):
    cam_data = bpy.data.cameras.new("BotCam")
    cam_data.type = "PERSP"
    cam_data.lens = lens
    cam_data.sensor_width = 36.0
    cam_obj = bpy.data.objects.new("BotCam", cam_data)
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

    add_area("KeyLight", (3.4, -4.6, 4.8), (0.15, 0, 0.9), 480.0, 2.5, (1.0, 0.97, 0.94))
    add_area("FillLight", (-3.6, -3.5, 2.3), (0.1, 0, 0.8), 170.0, 3.0, (0.72, 0.88, 1.0))
    add_area("RimLight", (-1.8, 4.0, 3.6), (0.15, 0, 0.95), 320.0, 2.2, (0.60, 0.90, 1.0))

    world = bpy.data.worlds.new("BotWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    bg.inputs["Color"].default_value = (0.04, 0.07, 0.14, 1.0)
    bg.inputs["Strength"].default_value = 0.70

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
    roughness=0.30,
    coat_weight=0.0,
    coat_roughness=0.06,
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
    bsdf.inputs["Coat Roughness"].default_value = coat_roughness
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


def add_sphere(name, radius, loc, scale, mat, parent=None):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=28, ring_count=18, radius=radius, location=loc)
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


def add_cone(name, r1, r2, depth, loc, rot, mat, segments=24, parent=None):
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


def build_receipt_ribbon(mat_paper, mat_ink, parent):
    mesh = bpy.data.meshes.new("ReceiptRibbonMesh")
    obj = bpy.data.objects.new("ReceiptRibbon", mesh)
    bpy.context.scene.collection.objects.link(obj)
    obj.parent = parent

    segs = 18
    width = 0.42
    total_h = 1.65
    verts, faces = [], []
    for i in range(segs + 1):
        t = i / segs
        z = t * total_h
        y = math.sin(t * math.pi * 3.0) * 0.08 * t
        x_off = math.sin(t * math.pi * 2.2) * 0.04 * t
        verts.append((-width * 0.5 + x_off, y, z))
        verts.append((width * 0.5 + x_off, y, z))
    for i in range(segs):
        a = i * 2
        faces.append((a, a + 1, a + 3, a + 2))
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    obj.data.materials.append(mat_paper)
    solid = obj.modifiers.new("Solidify", "SOLIDIFY")
    solid.thickness = 0.012
    for idx, frac in enumerate([0.22, 0.42, 0.62, 0.80, 0.91]):
        z = frac * total_h
        y = math.sin(frac * math.pi * 3.0) * 0.08 * frac
        x_off = math.sin(frac * math.pi * 2.2) * 0.04 * frac
        add_box(f"ReceiptLine_{idx}", (0.28 if idx % 2 == 0 else 0.19, 0.024, 0.045), (x_off, y, z), mat_ink, bevel=0.0, parent=obj)
    return obj


# =========================================================================
# 1. RUNNER (+1) — High-Res 384x384 OptiX Bake
# =========================================================================
def build_runner_bot():
    clear_scene()
    scene = bpy.context.scene
    setup_studio(scene, cam_pos=(1.85, -5.7, 2.0), target=(0.18, 0.0, 0.96), lens=74.0)

    mat_orange = make_mat("RunnerOrange", (0.95, 0.27, 0.05, 1.0), metallic=0.05, roughness=0.14, coat_weight=0.50, coat_roughness=0.04)
    mat_dark = make_mat("DarkChassis", (0.05, 0.08, 0.14, 1.0), metallic=0.68, roughness=0.28, coat_weight=0.2)
    mat_steel = make_mat("BrushedSteel", (0.76, 0.80, 0.86, 1.0), metallic=0.94, roughness=0.18)
    mat_rubber = make_mat("WheelRubber", (0.035, 0.04, 0.055, 1.0), roughness=0.65)
    mat_visor = make_mat("VisorGlass", (0.015, 0.025, 0.05, 1.0), metallic=0.1, roughness=0.05, coat_weight=0.75)
    mat_eye_cyan = make_mat("EyeCyan", (0.2, 0.95, 1.0, 1.0), emission_color=(0.15, 0.92, 1.0, 1.0), emission_strength=4.8)
    mat_eye_dizzy = make_mat("EyeDizzy", (1.0, 0.35, 0.15, 1.0), emission_color=(1.0, 0.42, 0.1, 1.0), emission_strength=4.8)
    mat_cardboard = make_mat("Cardboard", (0.78, 0.57, 0.33, 1.0), roughness=0.70)
    mat_tape = make_mat("Tape", (0.90, 0.80, 0.56, 1.0), roughness=0.26)
    mat_sticker = make_mat("ReturnSticker", (0.96, 0.25, 0.12, 1.0), roughness=0.32, emission_color=(0.96, 0.25, 0.12, 1.0), emission_strength=0.3)
    mat_paper = make_mat("ReceiptPaper", (0.98, 0.97, 0.94, 1.0), roughness=0.50, emission_color=(0.98, 0.97, 0.94, 1.0), emission_strength=0.22)
    mat_ink = make_mat("ReceiptInk", (0.07, 0.09, 0.15, 1.0), roughness=0.60)

    root = bpy.data.objects.new("RunnerRoot", None)
    scene.collection.objects.link(root)
    body = bpy.data.objects.new("BodyPivot", None)
    scene.collection.objects.link(body)
    body.parent = root
    body.location = (0, 0, 0.72)

    add_box("Chassis", (0.96, 0.86, 0.84), (0, 0, 0), mat_orange, bevel=0.14, parent=body)
    add_box("Bumper", (1.02, 0.92, 0.18), (0, 0, -0.34), mat_dark, bevel=0.04, parent=body)
    add_box("TopCollar", (0.64, 0.56, 0.10), (0, 0, 0.43), mat_steel, bevel=0.02, parent=body)

    hatch = bpy.data.objects.new("HatchPivot", None)
    scene.collection.objects.link(hatch)
    hatch.parent = body
    hatch.location = (-0.22, 0, 0.48)
    add_box("HatchLid", (0.44, 0.44, 0.06), (0.22, 0, 0.02), mat_dark, bevel=0.015, parent=hatch)

    ant = bpy.data.objects.new("AntPivot", None)
    scene.collection.objects.link(ant)
    ant.parent = body
    ant.location = (-0.28, 0.22, 0.46)
    add_cyl("AntStem", 0.025, 0.34, (0, 0, 0.17), (0, 0, 0), mat_steel, 14, 0.0, ant)
    add_sphere("AntTip", 0.068, (0, 0, 0.36), (1, 1, 1), mat_eye_cyan, ant)

    add_box("Visor", (0.14, 0.72, 0.38), (0.45, 0, 0.10), mat_visor, bevel=0.05, parent=body)
    happy = bpy.data.objects.new("HappyEyes", None)
    scene.collection.objects.link(happy)
    happy.parent = body
    add_sphere("EyeL", 0.098, (0.52, -0.17, 0.11), (0.45, 0.88, 1.15), mat_eye_cyan, happy)
    add_sphere("EyeR", 0.098, (0.52, 0.17, 0.11), (0.45, 0.88, 1.15), mat_eye_cyan, happy)

    dizzy = bpy.data.objects.new("DizzyEyes", None)
    scene.collection.objects.link(dizzy)
    dizzy.parent = body
    for s_idx, yp in enumerate([-0.17, 0.17]):
        add_box(f"DizA_{s_idx}", (0.04, 0.19, 0.046), (0.525, yp, 0.11), mat_eye_dizzy, 0.008, dizzy, (math.radians(45), 0, 0))
        add_box(f"DizB_{s_idx}", (0.04, 0.19, 0.046), (0.525, yp, 0.11), mat_eye_dizzy, 0.008, dizzy, (math.radians(-45), 0, 0))

    arms = bpy.data.objects.new("ArmsPivot", None)
    scene.collection.objects.link(arms)
    arms.parent = body
    arms.location = (0.28, 0, -0.14)
    for ys in [-0.46, 0.46]:
        add_cyl(f"Arm_{ys}", 0.07, 0.44, (0.22, ys * 0.92, 0), (0, math.radians(90), 0), mat_steel, 18, 0.015, arms)
        add_box(f"Claw_{ys}", (0.14, 0.09, 0.14), (0.46, ys * 0.82, 0), mat_dark, 0.02, arms)
    add_box("HeldParcel", (0.44, 0.56, 0.42), (0.64, 0, 0.03), mat_cardboard, 0.025, arms)
    add_box("ParcelTape", (0.45, 0.12, 0.43), (0.64, 0, 0.03), mat_tape, 0.005, arms)
    add_box("ParcelSticker", (0.02, 0.22, 0.14), (0.865, -0.12, 0.08), mat_sticker, 0.004, arms)

    receipt_p = bpy.data.objects.new("ReceiptPivot", None)
    scene.collection.objects.link(receipt_p)
    receipt_p.parent = body
    receipt_p.location = (0.02, 0, 0.45)
    build_receipt_ribbon(mat_paper, mat_ink, receipt_p)

    wheels = []
    for s_idx, yp in enumerate([-0.55, 0.55]):
        wp = bpy.data.objects.new(f"Wheel_{s_idx}", None)
        scene.collection.objects.link(wp)
        wp.parent = root
        wp.location = (0, yp, 0.34)
        wheels.append(wp)
        add_cyl(f"Tire_{s_idx}", 0.34, 0.24, (0, 0, 0), (math.radians(90), 0, 0), mat_rubber, 28, 0.03, wp)
        add_cyl(f"Hub_{s_idx}", 0.19, 0.26, (0, 0, 0), (math.radians(90), 0, 0), mat_steel, 20, 0.015, wp)
        add_cyl(f"Cap_{s_idx}", 0.09, 0.28, (0, 0, 0), (math.radians(90), 0, 0), mat_orange, 16, 0.01, wp)
        for k in range(6):
            ang = k * (math.pi / 3.0)
            add_box(f"Lug_{s_idx}_{k}", (0.06, 0.22, 0.08), (math.cos(ang) * 0.335, 0, math.sin(ang) * 0.335), mat_dark, 0.01, wp, (0, -ang, 0))

    set_tree_hidden(happy, False)
    set_tree_hidden(dizzy, True)
    set_tree_hidden(receipt_p, True)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(BLEND_DIR, "runner_bot.blend"))

    out_dir = os.path.join(TMP_DIR, "runner")
    os.makedirs(out_dir, exist_ok=True)
    for i in range(8):
        ph = (i / 8.0) * math.pi * 2.0
        for w in wheels:
            w.rotation_euler = (0, ph, 0)
        body.location = (0, 0, 0.72 + abs(math.sin(ph)) * 0.07)
        body.rotation_euler = (0, math.radians(6.0 + math.sin(ph) * 3.5), 0)
        arms.rotation_euler = (0, math.sin(ph * 2.0) * 0.08, 0)
        ant.rotation_euler = (0, -0.15 + math.sin(ph) * 0.18, 0)
        hatch.rotation_euler = (0, 0, 0)
        set_tree_hidden(happy, False)
        set_tree_hidden(dizzy, True)
        set_tree_hidden(receipt_p, True)
        scene.render.filepath = os.path.join(out_dir, f"frame_{i:02d}.png")
        bpy.ops.render.render(write_still=True)

    for j in range(10):
        t = j / 9.0
        set_tree_hidden(happy, True)
        set_tree_hidden(dizzy, False)
        set_tree_hidden(receipt_p, False)
        hatch.rotation_euler = (0, math.radians(-115.0 * min(1.0, t * 3.0)), 0)
        receipt_p.scale = (1.0, 1.0, max(0.05, min(1.0, t * 1.4)))
        receipt_p.rotation_euler = (math.sin(t * math.pi * 4.0) * 0.12, math.cos(t * math.pi * 3.0) * 0.10, 0)
        sq = 1.0 - 0.35 * max(0.0, t - 0.35) / 0.65
        body.scale = (1.0 + (1.0 - sq) * 0.25, 1.0 + (1.0 - sq) * 0.25, sq)
        body.location = (0, 0, 0.72 - (1.0 - sq) * 0.25)
        body.rotation_euler = (0, math.radians(-10.0 * math.sin(t * math.pi)), math.radians(t * 24.0))
        arms.rotation_euler = (0, math.radians(-28.0 * min(1.0, t * 2.0)), 0)
        ant.rotation_euler = (0, 0.35 * math.sin(t * math.pi * 5.0), 0)
        scene.render.filepath = os.path.join(out_dir, f"frame_{8 + j:02d}.png")
        bpy.ops.render.render(write_still=True)

    return out_dir, {
        "cols": 5,
        "rows": 4,
        "count": 18,
        "animations": {
            "travel": {"start": 0, "count": 8, "fps": 12, "loop": True},
            "recall": {"start": 8, "count": 10, "fps": 14, "loop": False},
        },
    }


# =========================================================================
# 2. SKIPPER (+2) — Sleek Cyan Courier (Folds into compact return cube)
# =========================================================================
def build_skipper_bot():
    clear_scene()
    scene = bpy.context.scene
    setup_studio(scene, cam_pos=(1.75, -5.2, 1.85), target=(0.05, 0.0, 0.85), lens=72.0)

    mat_cyan = make_mat("SkipperCyan", (0.04, 0.74, 0.96, 1.0), metallic=0.12, roughness=0.14, coat_weight=0.55)
    mat_white = make_mat("SkipperWhite", (0.92, 0.95, 1.0, 1.0), roughness=0.22, coat_weight=0.35)
    mat_dark = make_mat("SkipperDark", (0.04, 0.07, 0.13, 1.0), metallic=0.72, roughness=0.28)
    mat_steel = make_mat("SkipperSteel", (0.76, 0.82, 0.88, 1.0), metallic=0.95, roughness=0.18)
    mat_visor = make_mat("SkipperVisor", (0.01, 0.02, 0.04, 1.0), roughness=0.05, coat_weight=0.8)
    mat_eye = make_mat("SkipperEye", (0.65, 1.0, 0.25, 1.0), emission_color=(0.65, 1.0, 0.25, 1.0), emission_strength=4.8)
    mat_windup_led = make_mat("SkipperWindup", (1.0, 0.75, 0.05, 1.0), emission_color=(1.0, 0.72, 0.05, 1.0), emission_strength=4.5)
    mat_thruster = make_mat("ThrusterGlow", (0.15, 0.95, 1.0, 1.0), emission_color=(0.15, 0.95, 1.0, 1.0), emission_strength=5.5)

    root = bpy.data.objects.new("SkipperRoot", None)
    scene.collection.objects.link(root)
    body = bpy.data.objects.new("SkipperBody", None)
    scene.collection.objects.link(body)
    body.parent = root
    body.location = (0, 0, 0.64)

    # Sleek tapered courier wedge + swept side aero fins
    add_box("AeroHull", (0.88, 0.62, 0.56), (0, 0, 0.04), mat_cyan, 0.12, body, (0, math.radians(10), 0))
    add_box("TopLid", (0.62, 0.54, 0.12), (-0.02, 0, 0.34), mat_white, 0.03, body)
    fin_l = add_box("FinL", (0.58, 0.08, 0.32), (-0.18, -0.36, 0.14), mat_white, 0.02, body, (math.radians(-18), math.radians(-18), 0))
    fin_r = add_box("FinR", (0.58, 0.08, 0.32), (-0.18, 0.36, 0.14), mat_white, 0.02, body, (math.radians(18), math.radians(-18), 0))

    # Rear thruster nozzle
    add_cone("ThrusterBell", 0.16, 0.09, 0.24, (-0.48, 0, 0.02), (0, math.radians(-90), 0), mat_dark, 20, body)
    thruster_core = add_sphere("ThrusterCore", 0.11, (-0.58, 0, 0.02), (1.3, 0.85, 0.85), mat_thruster, body)

    # Expressive angled visor & eyes
    add_box("Visor", (0.12, 0.54, 0.28), (0.42, 0, 0.08), mat_visor, 0.04, body)
    eye_normal = bpy.data.objects.new("SkipperEyesNorm", None)
    scene.collection.objects.link(eye_normal)
    eye_normal.parent = body
    add_sphere("EyeL", 0.075, (0.48, -0.13, 0.09), (0.45, 1.1, 0.85), mat_eye, eye_normal)
    add_sphere("EyeR", 0.075, (0.48, 0.13, 0.09), (0.45, 1.1, 0.85), mat_eye, eye_normal)

    eye_wind = bpy.data.objects.new("SkipperEyesWindup", None)
    scene.collection.objects.link(eye_wind)
    eye_wind.parent = body
    add_box("WindBarL", (0.04, 0.16, 0.05), (0.48, -0.13, 0.10), mat_windup_led, 0.008, eye_wind, (math.radians(20), 0, 0))
    add_box("WindBarR", (0.04, 0.16, 0.05), (0.48, 0.13, 0.10), mat_windup_led, 0.008, eye_wind, (math.radians(-20), 0, 0))

    # Fast central monowheel
    wheel = bpy.data.objects.new("SkipperWheel", None)
    scene.collection.objects.link(wheel)
    wheel.parent = root
    wheel.location = (0, 0, 0.28)
    add_cyl("MonoTire", 0.28, 0.28, (0, 0, 0), (math.radians(90), 0, 0), mat_dark, 28, 0.03, wheel)
    add_cyl("MonoHub", 0.15, 0.30, (0, 0, 0), (math.radians(90), 0, 0), mat_steel, 20, 0.015, wheel)
    for k in range(4):
        ang = k * (math.pi / 2.0)
        add_box(f"MonoLug_{k}", (0.05, 0.26, 0.07), (math.cos(ang) * 0.275, 0, math.sin(ang) * 0.275), mat_cyan, 0.01, wheel, (0, -ang, 0))

    # Compact folded shipping cube (revealed at end of recall)
    folded_box = bpy.data.objects.new("FoldedBox", None)
    scene.collection.objects.link(folded_box)
    folded_box.parent = root
    folded_box.location = (0, 0, 0.44)
    add_box("CubeMain", (0.72, 0.72, 0.72), (0, 0, 0), mat_cyan, 0.05, folded_box)
    add_box("CubeBand1", (0.74, 0.14, 0.74), (0, 0, 0), mat_white, 0.01, folded_box)
    add_box("CubeBand2", (0.14, 0.74, 0.74), (0, 0, 0), mat_white, 0.01, folded_box)

    set_tree_hidden(eye_normal, False)
    set_tree_hidden(eye_wind, True)
    set_tree_hidden(folded_box, True)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(BLEND_DIR, "skipper_bot.blend"))

    out_dir = os.path.join(TMP_DIR, "skipper")
    os.makedirs(out_dir, exist_ok=True)

    # 0..5: travel (zippy lean forward)
    for i in range(6):
        ph = (i / 6.0) * math.pi * 2.0
        wheel.rotation_euler = (0, ph, 0)
        body.location = (0, 0, 0.64 + math.sin(ph * 2.0) * 0.04)
        body.rotation_euler = (0, math.radians(12.0 + math.sin(ph) * 4.0), 0)
        body.scale = (1, 1, 1)
        thruster_core.scale = (1.1 + 0.35 * math.sin(ph * 2.0), 0.9, 0.9)
        set_tree_hidden(eye_normal, False)
        set_tree_hidden(eye_wind, True)
        set_tree_hidden(folded_box, True)
        set_tree_hidden(body, False)
        set_tree_hidden(wheel, False)
        scene.render.filepath = os.path.join(out_dir, f"frame_{i:02d}.png")
        bpy.ops.render.render(write_still=True)

    # 6..9: windup (amber crouch before switching lanes!)
    for j in range(4):
        t = j / 3.0
        sq = 1.0 - 0.28 * math.sin(t * math.pi)
        body.scale = (1.0 + (1.0 - sq) * 0.35, 1.0 + (1.0 - sq) * 0.25, sq)
        body.location = (0, 0, 0.64 - (1.0 - sq) * 0.18)
        body.rotation_euler = (0, math.radians(-14.0 * math.sin(t * math.pi)), 0)
        set_tree_hidden(eye_normal, True)
        set_tree_hidden(eye_wind, False)
        set_tree_hidden(folded_box, True)
        scene.render.filepath = os.path.join(out_dir, f"frame_{6 + j:02d}.png")
        bpy.ops.render.render(write_still=True)

    # 10..17: recall (tuck wings and fold cleanly into compact box)
    for k in range(8):
        t = k / 7.0
        if t < 0.55:
            p = t / 0.55
            set_tree_hidden(body, False)
            set_tree_hidden(wheel, False)
            set_tree_hidden(folded_box, True)
            fin_l.rotation_euler = (math.radians(-18 * (1 - p)), math.radians(-18 * (1 - p)), 0)
            fin_r.rotation_euler = (math.radians(18 * (1 - p)), math.radians(-18 * (1 - p)), 0)
            body.scale = (1.0 - p * 0.22, 1.0 + p * 0.14, 1.0 - p * 0.25)
            body.location = (0, 0, 0.64 - p * 0.16)
            body.rotation_euler = (0, 0, math.radians(p * 35.0))
        else:
            p = (t - 0.55) / 0.45
            set_tree_hidden(body, True)
            set_tree_hidden(wheel, True)
            set_tree_hidden(folded_box, False)
            bounce = 1.0 + math.sin(p * math.pi) * 0.14
            folded_box.scale = (bounce, bounce, 2.0 - bounce)
            folded_box.rotation_euler = (0, 0, math.radians((1.0 - p) * 20.0))
        scene.render.filepath = os.path.join(out_dir, f"frame_{10 + k:02d}.png")
        bpy.ops.render.render(write_still=True)

    return out_dir, {
        "cols": 5,
        "rows": 4,
        "count": 18,
        "animations": {
            "travel": {"start": 0, "count": 6, "fps": 14, "loop": True},
            "windup": {"start": 6, "count": 4, "fps": 10, "loop": True},
            "recall": {"start": 10, "count": 8, "fps": 14, "loop": False},
        },
    }


# =========================================================================
# 3. GOLD RETURN (+3) — Brass Bot + Giant PRIORITY Crate + Overhead Magnet
# =========================================================================
def build_gold_return_bot():
    clear_scene()
    scene = bpy.context.scene
    setup_studio(scene, cam_pos=(2.2, -7.2, 2.45), target=(0.10, 0.0, 1.38), lens=68.0)

    mat_brass = make_mat("PolishedBrass", (0.95, 0.72, 0.18, 1.0), metallic=0.88, roughness=0.16, coat_weight=0.45)
    mat_gold_trim = make_mat("GoldTrim", (1.0, 0.85, 0.35, 1.0), metallic=0.95, roughness=0.12)
    mat_dark = make_mat("HeavyDark", (0.05, 0.07, 0.12, 1.0), metallic=0.75, roughness=0.30)
    mat_crate = make_mat("PriorityCrate", (0.94, 0.88, 0.72, 1.0), roughness=0.38, coat_weight=0.25)
    mat_priority_red = make_mat("PriorityStamp", (0.92, 0.18, 0.10, 1.0), roughness=0.30, emission_color=(0.92, 0.18, 0.10, 1.0), emission_strength=0.45)
    mat_beacon = make_mat("BeaconAmber", (1.0, 0.74, 0.08, 1.0), emission_color=(1.0, 0.72, 0.05, 1.0), emission_strength=5.0)
    mat_visor = make_mat("GoldVisor", (0.02, 0.03, 0.05, 1.0), roughness=0.05, coat_weight=0.8)
    mat_eye = make_mat("GoldEye", (1.0, 0.90, 0.35, 1.0), emission_color=(1.0, 0.86, 0.22, 1.0), emission_strength=4.5)
    mat_steel = make_mat("MagnetSteel", (0.76, 0.80, 0.86, 1.0), metallic=0.95, roughness=0.18)
    mat_mag_red = make_mat("MagnetRed", (0.90, 0.16, 0.12, 1.0), roughness=0.22, coat_weight=0.4)
    mat_mag_beam = make_mat("MagnetBeam", (0.20, 0.95, 1.0, 1.0), emission_color=(0.20, 0.95, 1.0, 1.0), emission_strength=4.5)

    root = bpy.data.objects.new("GoldRoot", None)
    scene.collection.objects.link(root)
    unit = bpy.data.objects.new("GoldUnit", None)
    scene.collection.objects.link(unit)
    unit.parent = root

    # Heavy brass wheeled base
    for s_idx, (xp, yp) in enumerate([(-0.34, -0.48), (0.34, -0.48), (-0.34, 0.48), (0.34, 0.48)]):
        add_cyl(f"HeavyWheel_{s_idx}", 0.24, 0.20, (xp, yp, 0.24), (math.radians(90), 0, 0), mat_dark, 24, 0.02, unit)
        add_cyl(f"HeavyHub_{s_idx}", 0.12, 0.22, (xp, yp, 0.24), (math.radians(90), 0, 0), mat_gold_trim, 16, 0.01, unit)

    add_box("BrassBase", (1.16, 0.92, 0.56), (0, 0, 0.56), mat_brass, 0.08, unit)
    add_box("GoldVisor", (0.12, 0.64, 0.26), (0.56, 0, 0.60), mat_visor, 0.03, unit)
    add_sphere("GEyeL", 0.075, (0.61, -0.15, 0.60), (0.45, 0.95, 0.95), mat_eye, unit)
    add_sphere("GEyeR", 0.075, (0.61, 0.15, 0.60), (0.45, 0.95, 0.95), mat_eye, unit)

    # Huge PRIORITY parcel crate stacked on top!
    add_box("HugeCrate", (0.98, 0.88, 0.78), (-0.04, 0, 1.24), mat_crate, 0.04, unit)
    add_box("CrateStrapsA", (1.00, 0.14, 0.80), (-0.04, 0, 1.24), mat_gold_trim, 0.01, unit)
    add_box("CrateStrapsB", (0.14, 0.90, 0.80), (-0.04, 0, 1.24), mat_gold_trim, 0.01, unit)
    add_box("PriorityPlate", (0.68, 0.04, 0.24), (-0.04, -0.45, 1.24), mat_priority_red, 0.01, unit)
    add_sphere("BeaconTop", 0.11, (0.32, 0, 1.68), (1, 1, 1.1), mat_beacon, unit)

    # Overhead horseshoe magnet assembly (drops down to gently lift Gold Return!)
    magnet = bpy.data.objects.new("MagnetLift", None)
    scene.collection.objects.link(magnet)
    magnet.parent = root
    magnet.location = (0.0, 0.0, 2.35)
    add_box("MagBridge", (0.76, 0.28, 0.20), (0, 0, 0.36), mat_mag_red, 0.03, magnet)
    add_box("MagArmL", (0.20, 0.28, 0.42), (-0.28, 0, 0.12), mat_mag_red, 0.02, magnet)
    add_box("MagArmR", (0.20, 0.28, 0.42), (0.28, 0, 0.12), mat_mag_red, 0.02, magnet)
    add_box("MagTipL", (0.22, 0.30, 0.14), (-0.28, 0, -0.14), mat_steel, 0.015, magnet)
    add_box("MagTipR", (0.22, 0.30, 0.14), (0.28, 0, -0.14), mat_steel, 0.015, magnet)
    add_cyl("MagFieldRing", 0.42, 0.04, (0, 0, -0.32), (0, 0, 0), mat_mag_beam, 24, 0.005, magnet)

    set_tree_hidden(magnet, True)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(BLEND_DIR, "gold_return_bot.blend"))

    out_dir = os.path.join(TMP_DIR, "gold_return")
    os.makedirs(out_dir, exist_ok=True)

    # 0..5: steady heavy roll
    for i in range(6):
        ph = (i / 6.0) * math.pi * 2.0
        unit.location = (0, 0, abs(math.sin(ph)) * 0.035)
        unit.rotation_euler = (0, math.radians(math.sin(ph) * 2.2), 0)
        set_tree_hidden(magnet, True)
        scene.render.filepath = os.path.join(out_dir, f"frame_{i:02d}.png")
        bpy.ops.render.render(write_still=True)

    # 6..14: recall — magnet lowers, snaps onto crate, gently lifts bot up!
    for j in range(9):
        t = j / 8.0
        set_tree_hidden(magnet, False)
        if t < 0.35:
            p = t / 0.35
            magnet.location = (0, 0, 2.55 - p * 0.50)
            unit.location = (0, 0, 0)
            unit.rotation_euler = (0, 0, 0)
        else:
            p = (t - 0.35) / 0.65
            lift = p * 0.85
            magnet.location = (0, 0, 2.05 + lift)
            unit.location = (0, 0, lift)
            unit.rotation_euler = (0, math.radians(math.sin(p * math.pi) * 6.0), math.radians(p * 12.0))
        scene.render.filepath = os.path.join(out_dir, f"frame_{6 + j:02d}.png")
        bpy.ops.render.render(write_still=True)

    return out_dir, {
        "cols": 5,
        "rows": 3,
        "count": 15,
        "animations": {
            "travel": {"start": 0, "count": 6, "fps": 10, "loop": True},
            "recall": {"start": 6, "count": 9, "fps": 12, "loop": False},
        },
    }


# =========================================================================
# 4. CLEANER (-1) — Round Cream Dome Floor-Polisher + Broom + Amber Base
# =========================================================================
def build_cleaner_bot():
    clear_scene()
    scene = bpy.context.scene
    setup_studio(scene, cam_pos=(1.9, -6.3, 2.15), target=(0.15, 0.0, 0.72), lens=70.0)

    mat_cream = make_mat("CleanerCream", (0.94, 0.91, 0.82, 1.0), roughness=0.22, coat_weight=0.45)
    mat_amber = make_mat("HazardAmber", (0.98, 0.64, 0.08, 1.0), roughness=0.24, coat_weight=0.35)
    mat_dark = make_mat("HazardBlack", (0.04, 0.06, 0.10, 1.0), metallic=0.4, roughness=0.40)
    mat_steel = make_mat("BroomHandle", (0.76, 0.80, 0.86, 1.0), metallic=0.92, roughness=0.20)
    mat_wood = make_mat("BroomBlock", (0.68, 0.45, 0.22, 1.0), roughness=0.55)
    mat_bristle = make_mat("BroomBristle", (0.86, 0.70, 0.36, 1.0), roughness=0.80)
    mat_visor = make_mat("CleanerVisor", (0.015, 0.025, 0.05, 1.0), roughness=0.05, coat_weight=0.8)
    mat_eye_happy = make_mat("EyeGentle", (0.25, 0.92, 1.0, 1.0), emission_color=(0.25, 0.92, 1.0, 1.0), emission_strength=4.5)
    mat_eye_sad = make_mat("EyeSad", (0.38, 0.62, 1.0, 1.0), emission_color=(0.38, 0.62, 1.0, 1.0), emission_strength=4.0)

    root = bpy.data.objects.new("CleanerRoot", None)
    scene.collection.objects.link(root)
    body = bpy.data.objects.new("CleanerBody", None)
    scene.collection.objects.link(body)
    body.parent = root

    # Wide low floor-polisher disc base + unmistakable amber/black stripes
    add_cyl("PolisherPad", 0.68, 0.14, (0, 0, 0.07), (0, 0, 0), mat_dark, 32, 0.02, body)
    add_cyl("AmberSkirt", 0.64, 0.22, (0, 0, 0.22), (0, 0, 0), mat_amber, 32, 0.03, body)
    for k in range(8):
        ang = k * (math.pi / 4.0)
        add_box(f"Stripe_{k}", (0.14, 0.12, 0.20), (math.cos(ang) * 0.60, math.sin(ang) * 0.60, 0.22), mat_dark, 0.01, body, (0, 0, ang))

    # Rounded cream dome upper body (unmistakable wide dome silhouette!)
    add_cyl("CreamLower", 0.56, 0.38, (0, 0, 0.50), (0, 0, 0), mat_cream, 32, 0.05, body)
    add_sphere("CreamDome", 0.56, (0, 0, 0.68), (1.0, 1.0, 0.72), mat_cream, body)

    # Wide gentle visor
    add_box("Visor", (0.16, 0.58, 0.26), (0.50, 0, 0.62), mat_visor, 0.05, body)
    eyes_ok = bpy.data.objects.new("CleanerEyesOk", None)
    scene.collection.objects.link(eyes_ok)
    eyes_ok.parent = body
    add_sphere("CEyeL", 0.082, (0.57, -0.14, 0.63), (0.45, 0.95, 1.05), mat_eye_happy, eyes_ok)
    add_sphere("CEyeR", 0.082, (0.57, 0.14, 0.63), (0.45, 0.95, 1.05), mat_eye_happy, eyes_ok)

    eyes_sad = bpy.data.objects.new("CleanerEyesSad", None)
    scene.collection.objects.link(eyes_sad)
    eyes_sad.parent = body
    add_box("SadL", (0.04, 0.16, 0.048), (0.57, -0.14, 0.60), mat_eye_sad, 0.008, eyes_sad, (math.radians(-22), 0, 0))
    add_box("SadR", (0.04, 0.16, 0.048), (0.57, 0.14, 0.60), mat_eye_sad, 0.008, eyes_sad, (math.radians(22), 0, 0))

    # Side arm + signature push-broom!
    broom_arm = bpy.data.objects.new("BroomArm", None)
    scene.collection.objects.link(broom_arm)
    broom_arm.parent = body
    broom_arm.location = (0.12, -0.58, 0.52)
    add_cyl("Handle", 0.032, 1.45, (0.28, 0, 0.18), (0, math.radians(28), 0), mat_steel, 14, 0.005, broom_arm)
    add_box("BroomHead", (0.16, 0.54, 0.10), (0.62, 0, -0.44), mat_wood, 0.02, broom_arm)
    add_box("BroomBristles", (0.14, 0.52, 0.16), (0.64, 0, -0.54), mat_bristle, 0.015, broom_arm)

    set_tree_hidden(eyes_ok, False)
    set_tree_hidden(eyes_sad, True)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(BLEND_DIR, "cleaner_bot.blend"))

    out_dir = os.path.join(TMP_DIR, "cleaner")
    os.makedirs(out_dir, exist_ok=True)

    # 0..5: cheerful floor-sweeping glide
    for i in range(6):
        ph = (i / 6.0) * math.pi * 2.0
        body.location = (0, 0, 0.02 * abs(math.sin(ph)))
        body.rotation_euler = (0, 0, math.radians(math.sin(ph) * 5.0))
        broom_arm.rotation_euler = (0, math.radians(math.sin(ph) * 14.0), 0)
        set_tree_hidden(eyes_ok, False)
        set_tree_hidden(eyes_sad, True)
        scene.render.filepath = os.path.join(out_dir, f"frame_{i:02d}.png")
        bpy.ops.render.render(write_still=True)

    # 6..14: mope reaction (slumps forward sadly, broom droops)
    for j in range(9):
        t = j / 8.0
        slump = math.sin(min(1.0, t * 1.4) * math.pi * 0.5)
        set_tree_hidden(eyes_ok, True)
        set_tree_hidden(eyes_sad, False)
        body.scale = (1.0 + slump * 0.08, 1.0 + slump * 0.08, 1.0 - slump * 0.14)
        body.rotation_euler = (0, math.radians(slump * 12.0), math.radians(-slump * 16.0))
        broom_arm.rotation_euler = (0, math.radians(slump * 28.0), 0)
        scene.render.filepath = os.path.join(out_dir, f"frame_{6 + j:02d}.png")
        bpy.ops.render.render(write_still=True)

    return out_dir, {
        "cols": 5,
        "rows": 3,
        "count": 15,
        "animations": {
            "travel": {"start": 0, "count": 6, "fps": 10, "loop": True},
            "mope": {"start": 6, "count": 9, "fps": 11, "loop": False},
        },
    }


def main():
    specs = {
        "runner": build_runner_bot(),
        "skipper": build_skipper_bot(),
        "gold_return": build_gold_return_bot(),
        "cleaner": build_cleaner_bot(),
    }
    manifest_info = {}
    for name, (frame_dir, cfg) in specs.items():
        manifest_info[name] = {"frameDir": frame_dir, **cfg}
    with open(os.path.join(TMP_DIR, "pack_specs.json"), "w") as f:
        json.dump(manifest_info, f, indent=2)
    print("ALL_4_BOTS_OPTIX_COMPLETE")


if __name__ == "__main__":
    main()
