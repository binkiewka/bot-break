import json
import math
import os
import bpy
from mathutils import Vector

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
ROOT_DIR = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
BLEND_DIR = os.path.join(SCRIPT_DIR, "blend")
TMP_DIR = os.path.join(SCRIPT_DIR, "tmp", "arena_bots_384")
OUT_ASSETS = os.path.join(ROOT_DIR, "web", "public", "assets")

os.makedirs(BLEND_DIR, exist_ok=True)
os.makedirs(TMP_DIR, exist_ok=True)
os.makedirs(OUT_ASSETS, exist_ok=True)

FRAME_SIZE = 384


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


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


def setup_studio(scene, cam_pos=(1.9, -6.1, 2.05), target=(0.10, 0.0, 0.88), lens=70.0):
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

    add_area("KeyLight", (3.4, -4.6, 4.8), (0.15, 0, 0.9), 510.0, 2.5, (1.0, 0.97, 0.94))
    add_area("FillLight", (-3.6, -3.5, 2.3), (0.1, 0, 0.8), 190.0, 3.0, (0.78, 0.91, 1.0))
    add_area("RimLight", (-1.8, 4.0, 3.6), (0.15, 0, 0.95), 350.0, 2.2, (0.68, 0.94, 1.0))

    world = bpy.data.worlds.new("BotWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    bg.inputs["Color"].default_value = (0.04, 0.07, 0.14, 1.0)
    bg.inputs["Strength"].default_value = 0.74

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
    roughness=0.28,
    coat_weight=0.0,
    coat_roughness=0.06,
    emission_color=(0.0, 0.0, 0.0, 1.0),
    emission_strength=0.0,
    transmission_weight=0.0,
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
    bsdf.inputs["Transmission Weight"].default_value = transmission_weight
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


def add_sphere(name, radius, loc, scale, mat, parent=None, segments=28, rings=18):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=segments, ring_count=rings, radius=radius, location=loc)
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


def add_torus(name, major_radius, minor_radius, loc, rot, mat, parent=None, major_seg=36, minor_seg=12):
    bpy.ops.mesh.primitive_torus_add(
        major_segments=major_seg,
        minor_segments=minor_seg,
        major_radius=major_radius,
        minor_radius=minor_radius,
        location=loc,
        rotation=rot,
    )
    obj = bpy.context.active_object
    obj.name = name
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


# =========================================================================
# 9. CRYO BOT (Frost Glider, +2)
# =========================================================================
def build_cryo_bot():
    clear_scene()
    scene = bpy.context.scene
    setup_studio(scene, cam_pos=(1.95, -6.2, 2.08), target=(0.10, 0.0, 0.86), lens=70.0)

    mat_white = make_mat("ArcticWhite", (0.90, 0.95, 1.0, 1.0), roughness=0.16, coat_weight=0.65)
    mat_cobalt = make_mat("CryoCobalt", (0.10, 0.34, 0.82, 1.0), metallic=0.62, roughness=0.22)
    mat_ice = make_mat("CryoIceDome", (0.58, 0.92, 1.0, 1.0), roughness=0.06, transmission_weight=0.72, coat_weight=0.80, emission_color=(0.18, 0.78, 1.0, 1.0), emission_strength=0.45)
    mat_dark = make_mat("CryoSlate", (0.04, 0.08, 0.16, 1.0), metallic=0.72, roughness=0.28)
    mat_cyan = make_mat("FrostGlow", (0.08, 0.94, 1.0, 1.0), emission_color=(0.08, 0.94, 1.0, 1.0), emission_strength=4.8)

    root = bpy.data.objects.new("CryoBotRoot", None)
    scene.collection.objects.link(root)

    # Hovering icy glow skid ring at base
    add_torus("FrostSkidRing", 0.56, 0.08, (0, 0, 0.20), (0, 0, 0), mat_cyan, root)
    add_cyl("LowerSkirt", 0.50, 0.22, (0, 0, 0.32), (0, 0, 0), mat_dark, 28, 0.02, root)

    # Sleek cobalt/white cryo canister body + translucent ice dome
    add_cyl("CanisterLower", 0.46, 0.52, (0, 0, 0.68), (0, 0, 0), mat_cobalt, 28, 0.03, root)
    add_cyl("CanisterChest", 0.49, 0.34, (0, 0, 0.98), (0, 0, 0), mat_white, 28, 0.03, root)
    add_sphere("IceDome", 0.42, (0, 0, 1.24), (1.0, 1.0, 0.92), mat_ice, root)
    add_cyl("DomeRing", 0.44, 0.08, (0, 0, 1.15), (0, 0, 0), mat_dark, 28, 0.01, root)

    # Glowing cyan visor slit
    add_box("VisorFrame", (0.18, 0.54, 0.20), (0.43, 0, 0.99), mat_dark, 0.02, root)
    add_box("VisorGlow", (0.10, 0.44, 0.10), (0.49, 0, 0.99), mat_cyan, 0.01, root)

    # Twin side thruster fins
    fin_l = add_box("ThrusterFinL", (0.46, 0.14, 0.52), (-0.06, -0.58, 0.78), mat_white, 0.03, root, (math.radians(-12), math.radians(-12), 0))
    add_cyl("FinNozzleL", 0.10, 0.14, (-0.30, -0.58, 0.72), (0, math.radians(90), 0), mat_cyan, 16, 0.01, root)
    fin_r = add_box("ThrusterFinR", (0.46, 0.14, 0.52), (-0.06, 0.58, 0.78), mat_white, 0.03, root, (math.radians(12), math.radians(-12), 0))
    add_cyl("FinNozzleR", 0.10, 0.14, (-0.30, 0.58, 0.72), (0, math.radians(90), 0), mat_cyan, 16, 0.01, root)

    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(BLEND_DIR, "cryo_bot_bot.blend"))

    out_dir = os.path.join(TMP_DIR, "cryo_bot")
    os.makedirs(out_dir, exist_ok=True)

    # 0..7: smooth hover-glide cycle
    for i in range(8):
        ph = (i / 8.0) * math.pi * 2.0
        root.location = (0, 0, 0.07 * math.sin(ph))
        root.rotation_euler = (math.radians(math.sin(ph) * 4.0), math.radians(8.5), 0)
        root.scale = (1.0, 1.0, 1.0)
        fin_l.rotation_euler = (math.radians(-12 + math.sin(ph) * 5.0), math.radians(-12), 0)
        fin_r.rotation_euler = (math.radians(12 - math.sin(ph) * 5.0), math.radians(-12), 0)
        scene.render.filepath = os.path.join(out_dir, f"frame_{i:02d}.png")
        bpy.ops.render.render(write_still=True)

    # 8..14: crisp spin & frosty lift recall
    for j in range(7):
        t = j / 6.0
        root.location = (-0.12 * t, 0, 0.85 * t)
        root.rotation_euler = (0, math.radians(-18 * t), t * math.pi * 2.0)
        s = 1.0 - 0.36 * t
        root.scale = (s, s, s)
        scene.render.filepath = os.path.join(out_dir, f"frame_{8 + j:02d}.png")
        bpy.ops.render.render(write_still=True)

    return out_dir, {
        "cols": 5,
        "rows": 3,
        "count": 15,
        "animations": {
            "travel": {"start": 0, "count": 8, "fps": 12, "loop": True},
            "recall": {"start": 8, "count": 7, "fps": 14, "loop": False},
        },
    }


# =========================================================================
# 10. FORGE BOT (Magma Hopper, +2)
# =========================================================================
def build_forge_bot():
    clear_scene()
    scene = bpy.context.scene
    setup_studio(scene, cam_pos=(2.0, -6.4, 2.15), target=(0.12, 0.0, 0.90), lens=68.0)

    mat_iron = make_mat("ForgeIron", (0.14, 0.15, 0.19, 1.0), metallic=0.86, roughness=0.30)
    mat_brass = make_mat("ForgeBrass", (0.86, 0.58, 0.22, 1.0), metallic=0.94, roughness=0.20)
    mat_molten = make_mat("ForgeMolten", (1.0, 0.34, 0.04, 1.0), emission_color=(1.0, 0.36, 0.04, 1.0), emission_strength=4.8)
    mat_amber = make_mat("ForgeEye", (1.0, 0.78, 0.14, 1.0), emission_color=(1.0, 0.78, 0.14, 1.0), emission_strength=4.2)

    root = bpy.data.objects.new("ForgeBotRoot", None)
    scene.collection.objects.link(root)

    # Articulated chunky walker legs
    leg_l = bpy.data.objects.new("WalkerLegL", None)
    scene.collection.objects.link(leg_l)
    leg_l.parent = root
    add_box("ThighL", (0.28, 0.24, 0.36), (0, -0.38, 0.34), mat_brass, 0.03, leg_l)
    add_box("FootL", (0.50, 0.28, 0.20), (0.06, -0.38, 0.10), mat_iron, 0.04, leg_l)

    leg_r = bpy.data.objects.new("WalkerLegR", None)
    scene.collection.objects.link(leg_r)
    leg_r.parent = root
    add_box("ThighR", (0.28, 0.24, 0.36), (0, 0.38, 0.34), mat_brass, 0.03, leg_r)
    add_box("FootR", (0.50, 0.28, 0.20), (0.06, 0.38, 0.10), mat_iron, 0.04, leg_r)

    torso = bpy.data.objects.new("ForgeTorso", None)
    scene.collection.objects.link(torso)
    torso.parent = root

    # Riveted furnace belly + glowing molten grate bars
    add_box("BoilerHull", (0.94, 0.94, 0.84), (0, 0, 0.90), mat_iron, 0.06, torso)
    add_box("BrassBelt", (1.00, 1.00, 0.16), (0, 0, 0.56), mat_brass, 0.03, torso)
    add_box("BrassCrown", (1.00, 1.00, 0.16), (0, 0, 1.28), mat_brass, 0.03, torso)
    add_box("MoltenBelly", (0.14, 0.64, 0.44), (0.43, 0, 0.84), mat_molten, 0.02, torso)
    for bz in [0.70, 0.84, 0.98]:
        add_box(f"GrateBar_{bz}", (0.10, 0.70, 0.06), (0.50, 0, bz), mat_iron, 0.01, torso)

    # Single cyclops amber furnace slit
    add_box("VisorHood", (0.22, 0.48, 0.18), (0.44, 0, 1.18), mat_brass, 0.02, torso)
    add_box("CyclopsGlow", (0.10, 0.36, 0.08), (0.51, 0, 1.18), mat_amber, 0.01, torso)

    # Twin top brass smokestack chimneys
    for tag, sy in [("L", -0.26), ("R", 0.26)]:
        add_cyl(f"Stack_{tag}", 0.12, 0.44, (-0.12, sy, 1.54), (0, math.radians(-10), 0), mat_brass, 20, 0.015, torso)
        add_cyl(f"StackLip_{tag}", 0.15, 0.08, (-0.16, sy, 1.74), (0, math.radians(-10), 0), mat_iron, 20, 0.01, torso)

    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(BLEND_DIR, "forge_bot_bot.blend"))

    out_dir = os.path.join(TMP_DIR, "forge_bot")
    os.makedirs(out_dir, exist_ok=True)

    # 0..7: stomp & bounce walker loop
    for i in range(8):
        ph = (i / 8.0) * math.pi * 2.0
        swing = math.sin(ph) * 0.28
        leg_l.rotation_euler = (0, swing, 0)
        leg_r.rotation_euler = (0, -swing, 0)
        torso.location = (0, 0, 0.04 * abs(math.sin(ph)))
        torso.rotation_euler = (math.radians(math.sin(ph) * 4.5), math.radians(4.0), 0)
        root.location = (0, 0, 0)
        root.rotation_euler = (0, 0, 0)
        root.scale = (1.0, 1.0, 1.0)
        scene.render.filepath = os.path.join(out_dir, f"frame_{i:02d}.png")
        bpy.ops.render.render(write_still=True)

    # 8..14: recoil blast & launch
    for j in range(7):
        t = j / 6.0
        root.location = (-0.10 * t, 0, 0.78 * t)
        root.rotation_euler = (0, math.radians(-26 * t), t * math.pi * 1.6)
        s = 1.0 - 0.34 * t
        root.scale = (s, s, s)
        scene.render.filepath = os.path.join(out_dir, f"frame_{8 + j:02d}.png")
        bpy.ops.render.render(write_still=True)

    return out_dir, {
        "cols": 5,
        "rows": 3,
        "count": 15,
        "animations": {
            "travel": {"start": 0, "count": 8, "fps": 12, "loop": True},
            "recall": {"start": 8, "count": 7, "fps": 14, "loop": False},
        },
    }


# =========================================================================
# 11. CYBER ORB (Holo-Sphere, +3 Aerial)
# =========================================================================
def build_cyber_orb():
    clear_scene()
    scene = bpy.context.scene
    setup_studio(scene, cam_pos=(1.9, -6.2, 2.0), target=(0.08, 0.0, 1.0), lens=70.0)

    mat_obsidian = make_mat("OrbObsidian", (0.035, 0.042, 0.08, 1.0), metallic=0.65, roughness=0.14, coat_weight=0.75)
    mat_chrome = make_mat("OrbChrome", (0.76, 0.82, 0.92, 1.0), metallic=0.96, roughness=0.14)
    mat_magenta = make_mat("OrbMagentaEye", (1.0, 0.14, 0.86, 1.0), emission_color=(1.0, 0.14, 0.86, 1.0), emission_strength=5.2)
    mat_cyan = make_mat("OrbCyanHalo", (0.06, 0.92, 1.0, 1.0), emission_color=(0.06, 0.92, 1.0, 1.0), emission_strength=4.5)

    root = bpy.data.objects.new("CyberOrbRoot", None)
    scene.collection.objects.link(root)

    # Central obsidian geodesic security sphere
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2, radius=0.46, location=(0, 0, 1.0))
    core = bpy.context.active_object
    core.name = "GeodesicCore"
    core.data.materials.append(mat_obsidian)
    core.parent = root

    # Brushed-chrome equatorial collar & electric-magenta cyclops eye ring
    add_cyl("EqCollar", 0.48, 0.12, (0, 0, 1.0), (0, 0, 0), mat_chrome, 32, 0.015, root)
    add_torus("CyclopsOuter", 0.18, 0.045, (0.43, 0, 1.02), (0, math.radians(90), 0), mat_chrome, root)
    add_torus("CyclopsGlow", 0.13, 0.035, (0.45, 0, 1.02), (0, math.radians(90), 0), mat_magenta, root)
    add_sphere("CyclopsPupil", 0.075, (0.46, 0, 1.02), (0.6, 1.0, 1.0), mat_cyan, root)

    # Twin angled silver sensor wings
    wing_l = add_box("SensorWingL", (0.34, 0.36, 0.07), (-0.06, -0.68, 1.12), mat_chrome, 0.02, root, (math.radians(-24), 0, math.radians(-16)))
    wing_r = add_box("SensorWingR", (0.34, 0.36, 0.07), (-0.06, 0.68, 1.12), mat_chrome, 0.02, root, (math.radians(24), 0, math.radians(16)))
    add_box("WingTipL", (0.28, 0.06, 0.08), (-0.06, -0.84, 1.19), mat_magenta, 0.01, root, (math.radians(-24), 0, math.radians(-16)))
    add_box("WingTipR", (0.28, 0.06, 0.08), (-0.06, 0.84, 1.19), mat_magenta, 0.01, root, (math.radians(24), 0, math.radians(16)))

    # Tilted spinning neon-cyan energy halo ring
    halo = add_torus("EnergyHalo", 0.74, 0.045, (0, 0, 1.0), (math.radians(22), math.radians(-14), 0), mat_cyan, root, major_seg=44)

    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(BLEND_DIR, "cyber_orb_bot.blend"))

    out_dir = os.path.join(TMP_DIR, "cyber_orb")
    os.makedirs(out_dir, exist_ok=True)

    # 0..7: smooth hover + spinning halo
    for i in range(8):
        ph = (i / 8.0) * math.pi * 2.0
        root.location = (0, 0, 0.08 * math.sin(ph))
        root.rotation_euler = (0, math.radians(6.0), math.radians(math.sin(ph) * 8.0))
        root.scale = (1.0, 1.0, 1.0)
        halo.rotation_euler = (math.radians(22), math.radians(-14), ph)
        wing_l.rotation_euler = (math.radians(-24 + math.sin(ph) * 6), 0, math.radians(-16))
        wing_r.rotation_euler = (math.radians(24 - math.sin(ph) * 6), 0, math.radians(16))
        scene.render.filepath = os.path.join(out_dir, f"frame_{i:02d}.png")
        bpy.ops.render.render(write_still=True)

    # 8..14: zipped spin upward recall
    for j in range(7):
        t = j / 6.0
        root.location = (-0.12 * t, 0, 0.88 * t)
        root.rotation_euler = (math.radians(28 * t), 0, t * math.pi * 2.4)
        halo.rotation_euler = (math.radians(22 + 45 * t), math.radians(-14), t * math.pi * 4.0)
        s = 1.0 - 0.36 * t
        root.scale = (s, s, s)
        scene.render.filepath = os.path.join(out_dir, f"frame_{8 + j:02d}.png")
        bpy.ops.render.render(write_still=True)

    return out_dir, {
        "cols": 5,
        "rows": 3,
        "count": 15,
        "animations": {
            "travel": {"start": 0, "count": 8, "fps": 12, "loop": True},
            "recall": {"start": 8, "count": 7, "fps": 14, "loop": False},
        },
    }


# =========================================================================
# 12. SPROUT BOT (Planter-Bot, +2)
# =========================================================================
def build_sprout_bot():
    clear_scene()
    scene = bpy.context.scene
    setup_studio(scene, cam_pos=(1.95, -6.2, 2.08), target=(0.10, 0.0, 0.86), lens=70.0)

    mat_cream = make_mat("CeramicCream", (0.94, 0.90, 0.80, 1.0), roughness=0.20, coat_weight=0.55)
    mat_copper = make_mat("BotCopper", (0.82, 0.46, 0.24, 1.0), metallic=0.92, roughness=0.22)
    mat_tread = make_mat("TreadDark", (0.06, 0.08, 0.09, 1.0), roughness=0.55)
    mat_visor = make_mat("VisorGlass", (0.02, 0.04, 0.04, 1.0), roughness=0.05, coat_weight=0.85)
    mat_emerald = make_mat("EmeraldEye", (0.16, 0.96, 0.56, 1.0), emission_color=(0.16, 0.96, 0.56, 1.0), emission_strength=4.5)
    mat_leaf = make_mat("SproutLeaf", (0.14, 0.78, 0.36, 1.0), roughness=0.24, coat_weight=0.40)

    root = bpy.data.objects.new("SproutBotRoot", None)
    scene.collection.objects.link(root)

    # Tiny brass treads
    add_box("TreadL", (0.92, 0.20, 0.22), (0, -0.36, 0.11), mat_tread, 0.06, root)
    add_box("TreadR", (0.92, 0.20, 0.22), (0, 0.36, 0.11), mat_tread, 0.06, root)
    for tx in [-0.28, 0.28]:
        add_cyl(f"WheelL_{tx}", 0.10, 0.24, (tx, -0.36, 0.11), (math.radians(90), 0, 0), mat_copper, 16, 0.01, root)
        add_cyl(f"WheelR_{tx}", 0.10, 0.24, (tx, 0.36, 0.11), (math.radians(90), 0, 0), mat_copper, 16, 0.01, root)

    body = bpy.data.objects.new("SproutBody", None)
    scene.collection.objects.link(body)
    body.parent = root

    # Rounded cream ceramic pot body & copper rim
    add_cyl("PotLower", 0.44, 0.52, (0, 0, 0.50), (0, 0, 0), mat_cream, 28, 0.06, body)
    add_sphere("PotDome", 0.46, (0, 0, 0.80), (1.0, 1.0, 0.82), mat_cream, body)
    add_cyl("CopperCollar", 0.47, 0.12, (0, 0, 0.74), (0, 0, 0), mat_copper, 28, 0.02, body)
    add_cyl("CrownCap", 0.24, 0.10, (0, 0, 1.15), (0, 0, 0), mat_copper, 24, 0.02, body)

    # Dark glass visor + bright emerald LED eyes
    add_box("FaceVisor", (0.20, 0.54, 0.24), (0.40, 0, 0.86), mat_visor, 0.04, body)
    add_sphere("EyeL", 0.065, (0.50, -0.13, 0.87), (0.6, 1.0, 1.1), mat_emerald, body)
    add_sphere("EyeR", 0.065, (0.50, 0.13, 0.87), (0.6, 1.0, 1.1), mat_emerald, body)

    # Stem & 2 crisp stylized 3D emerald leaves
    crown = bpy.data.objects.new("SproutCrown", None)
    scene.collection.objects.link(crown)
    crown.parent = body
    crown.location = (0, 0, 1.18)
    add_cyl("Stem", 0.045, 0.30, (0, 0, 0.14), (0, 0, 0), mat_leaf, 14, 0.01, crown)
    add_sphere("LeafL", 0.22, (0, -0.22, 0.30), (0.75, 1.45, 0.24), mat_leaf, crown)
    add_sphere("LeafR", 0.22, (0, 0.22, 0.30), (0.75, 1.45, 0.24), mat_leaf, crown)

    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(BLEND_DIR, "sprout_bot_bot.blend"))

    out_dir = os.path.join(TMP_DIR, "sprout_bot")
    os.makedirs(out_dir, exist_ok=True)

    # 0..7: cheerful roll & bobbing leaf sprout
    for i in range(8):
        ph = (i / 8.0) * math.pi * 2.0
        body.location = (0, 0, 0.03 * abs(math.sin(ph)))
        body.rotation_euler = (math.radians(math.sin(ph) * 4.5), math.radians(5.0), 0)
        crown.rotation_euler = (math.radians(math.sin(ph) * 14.0), 0, ph * 0.25)
        root.location = (0, 0, 0)
        root.rotation_euler = (0, 0, 0)
        root.scale = (1.0, 1.0, 1.0)
        scene.render.filepath = os.path.join(out_dir, f"frame_{i:02d}.png")
        bpy.ops.render.render(write_still=True)

    # 8..14: delighted spin & float upward recall
    for j in range(7):
        t = j / 6.0
        root.location = (-0.12 * t, 0, 0.82 * t)
        root.rotation_euler = (0, math.radians(-14 * t), t * math.pi * 2.2)
        s = 1.0 - 0.36 * t
        root.scale = (s, s, s)
        scene.render.filepath = os.path.join(out_dir, f"frame_{8 + j:02d}.png")
        bpy.ops.render.render(write_still=True)

    return out_dir, {
        "cols": 5,
        "rows": 3,
        "count": 15,
        "animations": {
            "travel": {"start": 0, "count": 8, "fps": 12, "loop": True},
            "recall": {"start": 8, "count": 7, "fps": 14, "loop": False},
        },
    }


def main():
    specs = {
        "cryo_bot": build_cryo_bot(),
        "forge_bot": build_forge_bot(),
        "cyber_orb": build_cyber_orb(),
        "sprout_bot": build_sprout_bot(),
    }
    manifest_info = {}
    for name, (frame_dir, cfg) in specs.items():
        manifest_info[name] = {"frameDir": frame_dir, **cfg}
    with open(os.path.join(TMP_DIR, "pack_specs.json"), "w") as f:
        json.dump(manifest_info, f, indent=2)
    print("ALL_4_ARENA_BOTS_OPTIX_COMPLETE")


if __name__ == "__main__":
    main()
