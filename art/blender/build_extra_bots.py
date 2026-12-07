import json
import math
import os
import bpy
from mathutils import Vector

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
ROOT_DIR = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
BLEND_DIR = os.path.join(SCRIPT_DIR, "blend")
TMP_DIR = os.path.join(SCRIPT_DIR, "tmp", "extra_bots_384")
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


def setup_studio(scene, cam_pos=(1.9, -5.9, 2.05), target=(0.12, 0.0, 0.86), lens=70.0):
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

    add_area("KeyLight", (3.4, -4.6, 4.8), (0.15, 0, 0.9), 490.0, 2.5, (1.0, 0.97, 0.94))
    add_area("FillLight", (-3.6, -3.5, 2.3), (0.1, 0, 0.8), 180.0, 3.0, (0.74, 0.89, 1.0))
    add_area("RimLight", (-1.8, 4.0, 3.6), (0.15, 0, 0.95), 340.0, 2.2, (0.62, 0.92, 1.0))

    world = bpy.data.worlds.new("BotWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    bg.inputs["Color"].default_value = (0.04, 0.07, 0.14, 1.0)
    bg.inputs["Strength"].default_value = 0.72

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


def add_cone(name, r1, r2, depth, loc, rot, mat, segments=18, parent=None):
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


# =========================================================================
# 5. ARMORED CRATE (2-hit, +3) — Heavy Steel Tank-Tread Crate + Split Shield
# =========================================================================
def build_armored_crate_bot():
    clear_scene()
    scene = bpy.context.scene
    setup_studio(scene, cam_pos=(2.05, -6.4, 2.2), target=(0.12, 0.0, 0.88), lens=68.0)

    mat_armor = make_mat("HeavyArmor", (0.28, 0.34, 0.44, 1.0), metallic=0.88, roughness=0.22)
    mat_tread = make_mat("TreadRubber", (0.04, 0.05, 0.08, 1.0), metallic=0.2, roughness=0.60)
    mat_hazard = make_mat("HazardYellow", (0.98, 0.72, 0.08, 1.0), roughness=0.22, coat_weight=0.45)
    mat_core = make_mat("CoreGlow", (1.0, 0.40, 0.05, 1.0), emission_color=(1.0, 0.40, 0.05, 1.0), emission_strength=4.5)
    mat_cyan = make_mat("VisorCyan", (0.15, 0.92, 1.0, 1.0), emission_color=(0.15, 0.92, 1.0, 1.0), emission_strength=4.0)
    mat_visor = make_mat("VisorDark", (0.015, 0.025, 0.05, 1.0), roughness=0.06, coat_weight=0.8)

    body = bpy.data.objects.new("ArmoredBody", None)
    scene.collection.objects.link(body)

    # Chunky tank treads
    add_box("TreadL", (1.28, 0.24, 0.32), (0, -0.54, 0.16), mat_tread, 0.08, body)
    add_box("TreadR", (1.28, 0.24, 0.32), (0, 0.54, 0.16), mat_tread, 0.08, body)
    for tx in [-0.42, 0.0, 0.42]:
        add_cyl(f"RoadWheelL_{tx}", 0.14, 0.28, (tx, -0.54, 0.16), (math.radians(90), 0, 0), mat_armor, 16, 0.01, body)
        add_cyl(f"RoadWheelR_{tx}", 0.14, 0.28, (tx, 0.54, 0.16), (math.radians(90), 0, 0), mat_armor, 16, 0.01, body)

    # Inner glowing power core (visible once cracked!)
    add_box("InnerChassis", (0.86, 0.84, 0.86), (0, 0, 0.74), mat_visor, 0.05, body)
    add_sphere("PowerCore", 0.30, (0.36, 0, 0.74), (0.9, 1.0, 1.0), mat_core, body)

    # Split left & right armored doors + yellow hazard chevrons
    door_l = bpy.data.objects.new("ArmorDoorL", None)
    scene.collection.objects.link(door_l)
    door_l.parent = body
    add_box("PlateL", (1.06, 0.46, 0.96), (0.02, -0.25, 0.76), mat_armor, 0.05, door_l)
    add_box("HazardL", (0.20, 0.44, 0.76), (0.50, -0.25, 0.76), mat_hazard, 0.02, door_l)
    add_box("VisorSlitL", (0.14, 0.30, 0.14), (0.56, -0.22, 0.92), mat_cyan, 0.01, door_l)

    door_r = bpy.data.objects.new("ArmorDoorR", None)
    scene.collection.objects.link(door_r)
    door_r.parent = body
    add_box("PlateR", (1.06, 0.46, 0.96), (0.02, 0.25, 0.76), mat_armor, 0.05, door_r)
    add_box("HazardR", (0.20, 0.44, 0.76), (0.50, 0.25, 0.76), mat_hazard, 0.02, door_r)
    add_box("VisorSlitR", (0.14, 0.30, 0.14), (0.56, 0.22, 0.92), mat_cyan, 0.01, door_r)

    # Heavy top roof shield plate
    roof = bpy.data.objects.new("ArmorRoof", None)
    scene.collection.objects.link(roof)
    roof.parent = body
    add_box("RoofCap", (1.16, 1.04, 0.22), (0, 0, 1.30), mat_armor, 0.05, roof)
    add_box("RoofTrim", (0.40, 0.92, 0.12), (-0.18, 0, 1.42), mat_hazard, 0.02, roof)

    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(BLEND_DIR, "armored_crate_bot.blend"))

    out_dir = os.path.join(TMP_DIR, "armored_crate")
    os.makedirs(out_dir, exist_ok=True)

    # 0..5: steady heavy roll
    for i in range(6):
        ph = (i / 6.0) * math.pi * 2.0
        body.location = (0, 0, 0.02 * abs(math.sin(ph)))
        body.rotation_euler = (0, math.radians(math.sin(ph) * 2.5), 0)
        door_l.location = (0, 0, 0)
        door_l.rotation_euler = (0, 0, 0)
        door_r.location = (0, 0, 0)
        door_r.rotation_euler = (0, 0, 0)
        roof.location = (0, 0, 0)
        roof.rotation_euler = (0, 0, 0)
        scene.render.filepath = os.path.join(out_dir, f"frame_{i:02d}.png")
        bpy.ops.render.render(write_still=True)

    # 6..11: cracked state (armor split ajar, core glowing brightly)
    for j in range(6):
        ph = (j / 6.0) * math.pi * 2.0
        body.location = (0, 0, 0.025 * abs(math.sin(ph)))
        body.rotation_euler = (math.radians(math.sin(ph * 2) * 3.5), 0, 0)
        door_l.location = (0.04, -0.14, 0)
        door_l.rotation_euler = (math.radians(-8), 0, math.radians(-18))
        door_r.location = (0.04, 0.14, 0)
        door_r.rotation_euler = (math.radians(8), 0, math.radians(18))
        roof.location = (0, 0, 0.10)
        roof.rotation_euler = (0, math.radians(-10), 0)
        scene.render.filepath = os.path.join(out_dir, f"frame_{6 + j:02d}.png")
        bpy.ops.render.render(write_still=True)

    # 12..19: recall explosion open & lift
    for k in range(8):
        t = k / 7.0
        door_l.location = (-0.1 * t, -0.45 * t, 0.15 * t)
        door_l.rotation_euler = (math.radians(-28 * t), 0, math.radians(-55 * t))
        door_r.location = (-0.1 * t, 0.45 * t, 0.15 * t)
        door_r.rotation_euler = (math.radians(28 * t), 0, math.radians(55 * t))
        roof.location = (0, 0, 0.65 * t)
        roof.rotation_euler = (0, math.radians(-42 * t), 0)
        body.location = (0, 0, 0.45 * t)
        body.rotation_euler = (0, 0, t * math.pi * 1.4)
        scene.render.filepath = os.path.join(out_dir, f"frame_{12 + k:02d}.png")
        bpy.ops.render.render(write_still=True)

    return out_dir, {
        "cols": 5,
        "rows": 4,
        "count": 20,
        "animations": {
            "travel": {"start": 0, "count": 6, "fps": 10, "loop": True},
            "cracked": {"start": 6, "count": 6, "fps": 12, "loop": True},
            "recall": {"start": 12, "count": 8, "fps": 14, "loop": False},
        },
    }


# =========================================================================
# 6. HOVER DRONE (+2, Aerial Lane) — Sleek Quad-Rotor Carrying Lime/Violet Box
# =========================================================================
def build_hover_drone_bot():
    clear_scene()
    scene = bpy.context.scene
    setup_studio(scene, cam_pos=(1.9, -6.2, 2.0), target=(0.1, 0.0, 0.95), lens=70.0)

    mat_white = make_mat("DroneShell", (0.92, 0.96, 1.0, 1.0), roughness=0.18, coat_weight=0.55)
    mat_dark = make_mat("DroneFrame", (0.07, 0.10, 0.18, 1.0), metallic=0.82, roughness=0.25)
    mat_cyan = make_mat("DroneCyan", (0.05, 0.92, 1.0, 1.0), emission_color=(0.05, 0.92, 1.0, 1.0), emission_strength=4.8)
    mat_lime = make_mat("ParcelLime", (0.64, 0.98, 0.12, 1.0), roughness=0.22, coat_weight=0.45)
    mat_violet = make_mat("ParcelTape", (0.68, 0.42, 0.98, 1.0), roughness=0.25)

    drone = bpy.data.objects.new("HoverDrone", None)
    scene.collection.objects.link(drone)

    # Central fuselage pod + cyan scanner eye
    add_sphere("ChassisPod", 0.38, (0, 0, 1.25), (1.35, 0.95, 0.56), mat_white, drone)
    add_box("ScannerEye", (0.12, 0.34, 0.14), (0.46, 0, 1.25), mat_cyan, 0.02, drone)
    add_cyl("UnderThruster", 0.24, 0.10, (0, 0, 1.02), (0, 0, 0), mat_cyan, 24, 0.01, drone)

    # 4 rotor arms + spinning blades
    rotors = []
    for idx, (ax, ay) in enumerate([(-0.48, -0.52), (0.48, -0.52), (-0.48, 0.52), (0.48, 0.52)]):
        arm_ang = math.atan2(ay, ax)
        add_box(f"RotorArm_{idx}", (0.76, 0.10, 0.08), (ax * 0.55, ay * 0.55, 1.28), mat_dark, 0.02, drone, (0, 0, arm_ang))
        add_cyl(f"MotorHub_{idx}", 0.12, 0.16, (ax, ay, 1.32), (0, 0, 0), mat_dark, 20, 0.01, drone)
        blade = add_box(f"Blade_{idx}", (0.64, 0.09, 0.025), (ax, ay, 1.42), mat_cyan if idx % 2 == 0 else mat_white, 0.005, drone)
        rotors.append(blade)

    # Slung neon-lime return parcel underneath
    parcel = bpy.data.objects.new("SlungParcel", None)
    scene.collection.objects.link(parcel)
    parcel.parent = drone
    add_box("Straps", (0.14, 0.58, 0.32), (0, 0, 0.92), mat_dark, 0.01, parcel)
    add_box("LimeCrate", (0.68, 0.58, 0.54), (0, 0, 0.54), mat_lime, 0.04, parcel)
    add_box("VioletBand", (0.70, 0.16, 0.56), (0, 0, 0.54), mat_violet, 0.02, parcel)

    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(BLEND_DIR, "hover_drone_bot.blend"))

    out_dir = os.path.join(TMP_DIR, "hover_drone")
    os.makedirs(out_dir, exist_ok=True)

    # 0..5: hovering forward tilt & rotor spin
    for i in range(6):
        ph = (i / 6.0) * math.pi * 2.0
        drone.location = (0, 0, 0.08 * math.sin(ph))
        drone.rotation_euler = (0, math.radians(10), 0)
        parcel.rotation_euler = (0, math.radians(-8 + math.sin(ph) * 5.0), 0)
        for idx, blade in enumerate(rotors):
            blade.rotation_euler = (0, 0, i * 1.15 + idx * 0.7)
        scene.render.filepath = os.path.join(out_dir, f"frame_{i:02d}.png")
        bpy.ops.render.render(write_still=True)

    # 6..13: recalled spin & zip upward
    for j in range(8):
        t = j / 7.0
        drone.location = (-0.15 * t, 0, 0.95 * t)
        drone.rotation_euler = (math.radians(32 * t), math.radians(-22 * t), t * math.pi * 2.2)
        drone.scale = (1.0 - 0.35 * t, 1.0 - 0.35 * t, 1.0 - 0.35 * t)
        for idx, blade in enumerate(rotors):
            blade.rotation_euler = (0, 0, (6 + j) * 1.8)
        scene.render.filepath = os.path.join(out_dir, f"frame_{6 + j:02d}.png")
        bpy.ops.render.render(write_still=True)

    return out_dir, {
        "cols": 5,
        "rows": 3,
        "count": 14,
        "animations": {
            "travel": {"start": 0, "count": 6, "fps": 14, "loop": True},
            "recall": {"start": 6, "count": 8, "fps": 14, "loop": False},
        },
    }


# =========================================================================
# 7. DEPOT CAT ON ROOMBA (-2, Distractor) — Ginger Tabby Cat Riding Vacuum
# =========================================================================
def build_depot_cat_bot():
    clear_scene()
    scene = bpy.context.scene
    setup_studio(scene, cam_pos=(1.95, -6.2, 2.15), target=(0.10, 0.0, 0.76), lens=70.0)

    mat_roomba = make_mat("RoombaWhite", (0.94, 0.96, 0.99, 1.0), roughness=0.16, coat_weight=0.55)
    mat_teal = make_mat("RoombaTeal", (0.08, 0.82, 0.78, 1.0), emission_color=(0.08, 0.82, 0.78, 1.0), emission_strength=2.2)
    mat_dark = make_mat("RoombaBumper", (0.06, 0.09, 0.14, 1.0), roughness=0.45)
    mat_fur = make_mat("TabbyOrange", (0.96, 0.48, 0.14, 1.0), roughness=0.55)
    mat_cream = make_mat("TabbyBelly", (0.99, 0.92, 0.82, 1.0), roughness=0.55)
    mat_pink = make_mat("CatPink", (0.98, 0.50, 0.58, 1.0), roughness=0.35)
    mat_eye = make_mat("CatEye", (0.02, 0.03, 0.04, 1.0), roughness=0.04, coat_weight=0.9)
    mat_eye_shine = make_mat("CatShine", (1.0, 1.0, 1.0, 1.0), emission_color=(1, 1, 1, 1), emission_strength=4.5)

    root = bpy.data.objects.new("CatRoombaRoot", None)
    scene.collection.objects.link(root)

    roomba = bpy.data.objects.new("Roomba", None)
    scene.collection.objects.link(roomba)
    roomba.parent = root
    add_cyl("VacBase", 0.68, 0.16, (0, 0, 0.10), (0, 0, 0), mat_dark, 32, 0.02, roomba)
    add_cyl("VacShell", 0.64, 0.14, (0, 0, 0.22), (0, 0, 0), mat_roomba, 32, 0.02, roomba)
    add_cyl("VacGlowRing", 0.34, 0.05, (0, 0, 0.29), (0, 0, 0), mat_teal, 28, 0.01, roomba)

    cat = bpy.data.objects.new("TabbyCat", None)
    scene.collection.objects.link(cat)
    cat.parent = root
    # Chubby sitting loaf body + white chest
    add_sphere("CatBody", 0.38, (-0.05, 0, 0.56), (1.18, 0.92, 0.88), mat_fur, cat)
    add_sphere("CatChest", 0.24, (0.20, 0, 0.54), (0.85, 0.78, 0.85), mat_cream, cat)
    # Paws
    add_sphere("PawL", 0.11, (0.34, -0.15, 0.35), (1.25, 0.9, 0.68), mat_cream, cat)
    add_sphere("PawR", 0.11, (0.34, 0.15, 0.35), (1.25, 0.9, 0.68), mat_cream, cat)

    # Head + triangular ears + expressive eyes & pink nose
    head = bpy.data.objects.new("CatHead", None)
    scene.collection.objects.link(head)
    head.parent = cat
    add_sphere("Skull", 0.30, (0.28, 0, 0.96), (0.95, 1.08, 0.94), mat_fur, head)
    add_sphere("Muzzle", 0.14, (0.50, 0, 0.89), (0.75, 1.15, 0.72), mat_cream, head)
    add_sphere("Nose", 0.055, (0.58, 0, 0.93), (0.8, 1.0, 0.8), mat_pink, head)
    add_cone("EarL", 0.12, 0.02, 0.25, (0.25, -0.19, 1.24), (math.radians(-16), math.radians(10), 0), mat_fur, 12, head)
    add_cone("EarR", 0.12, 0.02, 0.25, (0.25, 0.19, 1.24), (math.radians(16), math.radians(10), 0), mat_fur, 12, head)
    add_sphere("EyeL", 0.068, (0.52, -0.13, 1.01), (0.65, 0.95, 1.15), mat_eye, head)
    add_sphere("EyeR", 0.068, (0.52, 0.13, 1.01), (0.65, 0.95, 1.15), mat_eye, head)
    add_sphere("GlintL", 0.022, (0.56, -0.14, 1.03), (1, 1, 1), mat_eye_shine, head)
    add_sphere("GlintR", 0.022, (0.56, 0.14, 1.03), (1, 1, 1), mat_eye_shine, head)

    # Upright curved tail
    tail = bpy.data.objects.new("CatTail", None)
    scene.collection.objects.link(tail)
    tail.parent = cat
    tail.location = (-0.42, 0, 0.56)
    add_cyl("TailBase", 0.075, 0.48, (-0.10, 0, 0.22), (0, math.radians(-26), 0), mat_fur, 16, 0.02, tail)
    add_sphere("TailTip", 0.085, (-0.21, 0, 0.45), (1.0, 1.0, 1.0), mat_cream, tail)

    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(BLEND_DIR, "depot_cat_bot.blend"))

    out_dir = os.path.join(TMP_DIR, "depot_cat")
    os.makedirs(out_dir, exist_ok=True)

    # 0..5: happy Roomba cruise + tail sway
    for i in range(6):
        ph = (i / 6.0) * math.pi * 2.0
        root.location = (0, 0, 0.02 * abs(math.sin(ph)))
        roomba.rotation_euler = (0, 0, ph * 0.5)
        tail.rotation_euler = (math.radians(math.sin(ph) * 20.0), 0, 0)
        head.rotation_euler = (0, 0, math.radians(math.sin(ph) * 6.0))
        cat.scale = (1.0, 1.0, 1.0)
        scene.render.filepath = os.path.join(out_dir, f"frame_{i:02d}.png")
        bpy.ops.render.render(write_still=True)

    # 6..13: startled puffed-up hiss/mope when accidentally zapped!
    for j in range(8):
        t = j / 7.0
        jump = math.sin(min(1.0, t * 1.6) * math.pi)
        root.location = (0, 0, 0.28 * jump)
        cat.scale = (0.94, 1.12, 1.14)
        tail.rotation_euler = (0, math.radians(-35), 0)
        head.rotation_euler = (math.radians(math.sin(t * math.pi * 4) * 14), 0, math.radians(-18))
        roomba.rotation_euler = (0, 0, t * math.pi * 3.0)
        scene.render.filepath = os.path.join(out_dir, f"frame_{6 + j:02d}.png")
        bpy.ops.render.render(write_still=True)

    return out_dir, {
        "cols": 5,
        "rows": 3,
        "count": 14,
        "animations": {
            "travel": {"start": 0, "count": 6, "fps": 10, "loop": True},
            "mope": {"start": 6, "count": 8, "fps": 13, "loop": False},
        },
    }


# =========================================================================
# 8. VOLATILE BATTERY BOT (EMP 1.5s Jam Distractor) — Crimson HV Cell + Coils
# =========================================================================
def build_battery_bot():
    clear_scene()
    scene = bpy.context.scene
    setup_studio(scene, cam_pos=(1.9, -6.2, 2.05), target=(0.12, 0.0, 0.88), lens=70.0)

    mat_red = make_mat("BatteryCrimson", (0.86, 0.14, 0.16, 1.0), metallic=0.35, roughness=0.20, coat_weight=0.5)
    mat_yellow = make_mat("VoltYellow", (1.0, 0.80, 0.06, 1.0), roughness=0.18, emission_color=(1.0, 0.80, 0.06, 1.0), emission_strength=2.8)
    mat_dark = make_mat("BatteryCap", (0.06, 0.08, 0.13, 1.0), metallic=0.80, roughness=0.28)
    mat_copper = make_mat("CoilCopper", (0.88, 0.45, 0.20, 1.0), metallic=0.94, roughness=0.18)
    mat_arc = make_mat("ElectricArc", (0.20, 0.94, 1.0, 1.0), emission_color=(0.20, 0.94, 1.0, 1.0), emission_strength=6.5)

    root = bpy.data.objects.new("BatteryRoot", None)
    scene.collection.objects.link(root)

    # Stubby mechanical feet
    add_box("FootL", (0.42, 0.22, 0.16), (0.04, -0.26, 0.08), mat_dark, 0.04, root)
    add_box("FootR", (0.42, 0.22, 0.16), (0.04, 0.26, 0.08), mat_dark, 0.04, root)

    body = bpy.data.objects.new("BatteryBody", None)
    scene.collection.objects.link(body)
    body.parent = root

    # Tall crimson canister cell + dark hazard rings
    add_cyl("CellCore", 0.46, 0.94, (0, 0, 0.66), (0, 0, 0), mat_red, 32, 0.04, body)
    add_cyl("HazardCollar", 0.49, 0.16, (0, 0, 0.28), (0, 0, 0), mat_yellow, 32, 0.02, body)
    add_cyl("TopRim", 0.49, 0.16, (0, 0, 1.08), (0, 0, 0), mat_dark, 32, 0.02, body)

    # High-voltage lightning bolt emblem on front
    add_box("BoltTop", (0.10, 0.16, 0.28), (0.45, -0.04, 0.80), mat_yellow, 0.015, body, (math.radians(-22), 0, 0))
    add_box("BoltBot", (0.10, 0.16, 0.28), (0.45, 0.04, 0.58), mat_yellow, 0.015, body, (math.radians(-22), 0, 0))

    # Twin top copper Tesla coils + crackling arc
    add_cyl("CoilL", 0.09, 0.34, (0, -0.22, 1.28), (0, 0, 0), mat_copper, 16, 0.01, body)
    add_cyl("CoilR", 0.09, 0.34, (0, 0.22, 1.28), (0, 0, 0), mat_copper, 16, 0.01, body)
    add_sphere("TipL", 0.12, (0, -0.22, 1.46), (1, 1, 1), mat_yellow, body)
    add_sphere("TipR", 0.12, (0, 0.22, 1.46), (1, 1, 1), mat_yellow, body)
    arc = add_box("SparkArc", (0.06, 0.44, 0.06), (0, 0, 1.46), mat_arc, 0.01, body)

    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(BLEND_DIR, "battery_bot_bot.blend"))

    out_dir = os.path.join(TMP_DIR, "battery_bot")
    os.makedirs(out_dir, exist_ok=True)

    # 0..5: waddle + buzzing spark arc between coils
    for i in range(6):
        ph = (i / 6.0) * math.pi * 2.0
        body.location = (0, 0, 0.03 * abs(math.sin(ph)))
        body.rotation_euler = (math.radians(math.sin(ph) * 6.0), 0, 0)
        set_tree_hidden(arc, i % 2 == 1)
        arc.rotation_euler = (math.radians((i - 2) * 8), 0, 0)
        scene.render.filepath = os.path.join(out_dir, f"frame_{i:02d}.png")
        bpy.ops.render.render(write_still=True)

    # 6..13: overcharge EMP burst flare (tilts back with big glowing arc)
    for j in range(8):
        t = j / 7.0
        set_tree_hidden(arc, False)
        s = 1.0 + math.sin(t * math.pi) * 1.4
        arc.scale = (s, s, s)
        body.rotation_euler = (0, math.radians(-18 * math.sin(t * math.pi)), math.radians(t * 24))
        body.location = (0, 0, 0.14 * math.sin(t * math.pi))
        scene.render.filepath = os.path.join(out_dir, f"frame_{6 + j:02d}.png")
        bpy.ops.render.render(write_still=True)

    return out_dir, {
        "cols": 5,
        "rows": 3,
        "count": 14,
        "animations": {
            "travel": {"start": 0, "count": 6, "fps": 12, "loop": True},
            "mope": {"start": 6, "count": 8, "fps": 14, "loop": False},
        },
    }


def main():
    specs = {
        "armored_crate": build_armored_crate_bot(),
        "hover_drone": build_hover_drone_bot(),
        "depot_cat": build_depot_cat_bot(),
        "battery_bot": build_battery_bot(),
    }
    manifest_info = {}
    for name, (frame_dir, cfg) in specs.items():
        manifest_info[name] = {"frameDir": frame_dir, **cfg}
    with open(os.path.join(TMP_DIR, "pack_specs.json"), "w") as f:
        json.dump(manifest_info, f, indent=2)
    print("ALL_4_EXTRA_BOTS_OPTIX_COMPLETE")


if __name__ == "__main__":
    main()
