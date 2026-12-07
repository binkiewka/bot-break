import math
import os
import sys
import bpy
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Vector

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
ROOT_DIR = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
IMG_DIR = os.path.join(ROOT_DIR, "art", "images")
BLEND_DIR = os.path.join(SCRIPT_DIR, "blend")
OUT_ASSETS = os.path.join(ROOT_DIR, "web", "public", "assets")

os.makedirs(BLEND_DIR, exist_ok=True)
os.makedirs(OUT_ASSETS, exist_ok=True)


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
        except Exception as exc:
            print(f"GPU init skip {dev_type}: {exc}")
    scene.cycles.device = "CPU"


def make_principled(
    name,
    base_color,
    metallic=0.0,
    roughness=0.35,
    coat_weight=0.0,
    coat_roughness=0.08,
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


def make_image_material(name, img_path, roughness=0.32, emission_strength=0.18):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Coat Weight"].default_value = 0.28
    bsdf.inputs["Emission Strength"].default_value = emission_strength

    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = bpy.data.images.load(img_path)
    tex.interpolation = "Cubic"
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Emission Color"])
    return mat


def add_box(name, size, location, mat, collection, bevel=0.03, rot=(0, 0, 0)):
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
    for col in list(obj.users_collection):
        col.objects.unlink(obj)
    collection.objects.link(obj)
    return obj


def add_cyl(name, radius, depth, location, rot, mat, collection, segments=24, bevel=0.015):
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
    for col in list(obj.users_collection):
        col.objects.unlink(obj)
    collection.objects.link(obj)
    return obj


def add_poster_quad(name, width, height, location, rot_euler, mat, collection):
    mesh = bpy.data.meshes.new(name + "_Mesh")
    obj = bpy.data.objects.new(name, mesh)
    collection.objects.link(obj)

    hw = width * 0.5
    hh = height * 0.5
    verts = [(-hw, 0.0, -hh), (hw, 0.0, -hh), (hw, 0.0, hh), (-hw, 0.0, hh)]
    faces = [(0, 1, 2, 3)]
    mesh.from_pydata(verts, [], faces)

    uv_layer = mesh.uv_layers.new(name="UVMap")
    uvs = [(0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0)]
    for loop_idx, uv in enumerate(uvs):
        uv_layer.data[loop_idx].uv = uv
    mesh.update()

    obj.data.materials.append(mat)
    obj.location = location
    obj.rotation_euler = rot_euler
    return obj


def solve_lane_y_for_canvas_v(scene, cam_obj, target_canvas_v, z_plane, y_min=-12.0, y_max=8.0):
    lo, hi = y_min, y_max
    for _ in range(48):
        mid = 0.5 * (lo + hi)
        ndc = world_to_camera_view(scene, cam_obj, Vector((0.0, mid, z_plane)))
        canvas_v = 1.0 - ndc.y
        if canvas_v > target_canvas_v:
            lo = mid
        else:
            hi = mid
    mid = 0.5 * (lo + hi)
    ndc = world_to_camera_view(scene, cam_obj, Vector((0.0, mid, z_plane)))
    return mid, 1.0 - ndc.y


def build_conveyor(name_prefix, y_center, z_top, length_x, mat_steel, mat_belt, mat_orange, mat_dark, mat_amber, col):
    add_box(f"{name_prefix}_Beam", (length_x, 1.62, 0.36), (0.0, y_center, z_top - 0.22), mat_dark, col, bevel=0.035)
    add_box(f"{name_prefix}_FrontRail", (length_x, 0.15, 0.24), (0.0, y_center - 0.84, z_top - 0.03), mat_steel, col, bevel=0.03)
    add_box(f"{name_prefix}_BackRail", (length_x, 0.15, 0.24), (0.0, y_center + 0.84, z_top - 0.03), mat_steel, col, bevel=0.03)
    add_box(f"{name_prefix}_Belt", (length_x - 0.2, 1.46, 0.09), (0.0, y_center, z_top - 0.045), mat_belt, col, bevel=0.01)

    rib_count = 18
    for i in range(rib_count):
        rx = -length_x * 0.45 + (i / (rib_count - 1)) * (length_x * 0.90)
        add_box(f"{name_prefix}_Rib_{i}", (0.08, 1.42, 0.025), (rx, y_center, z_top + 0.004), mat_dark, col, bevel=0.005)
        if i % 2 == 0:
            add_box(f"{name_prefix}_OrangeTab_{i}", (0.30, 0.06, 0.09), (rx, y_center - 0.89, z_top - 0.01), mat_orange, col, bevel=0.01)
            add_box(f"{name_prefix}_Bolt_{i}", (0.06, 0.04, 0.06), (rx + 0.35, y_center - 0.90, z_top - 0.01), mat_steel, col, bevel=0.008)

    # Side dispatch chute arches framing belt entry/exit at far left/right
    for side, sx in [("L", -length_x * 0.43), ("R", length_x * 0.43)]:
        add_box(f"{name_prefix}_ChuteHood_{side}", (1.35, 1.95, 1.55), (sx, y_center, z_top + 0.85), mat_dark, col, bevel=0.06)
        add_box(f"{name_prefix}_ChuteTrim_{side}", (1.40, 2.00, 0.16), (sx, y_center, z_top + 1.55), mat_orange, col, bevel=0.02)
        add_box(f"{name_prefix}_ChuteBeacon_{side}", (0.24, 0.24, 0.18), (sx, y_center - 0.65, z_top + 1.70), mat_amber, col, bevel=0.03)

    for sx in [-7.8, -2.6, 2.6, 7.8]:
        leg_h = z_top - 0.30
        if leg_h > 0.1:
            add_box(f"{name_prefix}_Leg_{sx}", (0.40, 1.18, leg_h), (sx, y_center, leg_h * 0.5), mat_dark, col, bevel=0.025)


def build_arena():
    clear_scene()
    scene = bpy.context.scene
    enable_optix_gpu(scene)

    base_col = bpy.data.collections.new("ArenaBase")
    fg_col = bpy.data.collections.new("ArenaForeground")
    scene.collection.children.link(base_col)
    scene.collection.children.link(fg_col)

    mat_navy_wall = make_principled("NavyWall", (0.045, 0.085, 0.19, 1.0), metallic=0.18, roughness=0.42, coat_weight=0.12)
    mat_navy_frame = make_principled("NavyFrame", (0.025, 0.048, 0.12, 1.0), metallic=0.52, roughness=0.28, coat_weight=0.25)
    mat_epoxy_floor = make_principled("EpoxyFloor", (0.026, 0.044, 0.092, 1.0), metallic=0.06, roughness=0.15, coat_weight=0.40, coat_roughness=0.04)
    mat_steel = make_principled("BrushedSteel", (0.72, 0.77, 0.84, 1.0), metallic=0.95, roughness=0.18)
    mat_dark_steel = make_principled("DarkSteel", (0.065, 0.095, 0.16, 1.0), metallic=0.80, roughness=0.30)
    mat_belt = make_principled("BeltRubber", (0.038, 0.048, 0.072, 1.0), metallic=0.08, roughness=0.55)
    mat_orange = make_principled("SafetyOrange", (0.96, 0.28, 0.06, 1.0), roughness=0.22, coat_weight=0.40, emission_color=(0.96, 0.28, 0.06, 1.0), emission_strength=0.18)
    mat_amber = make_principled("AmberBeacon", (1.0, 0.65, 0.08, 1.0), roughness=0.15, emission_color=(1.0, 0.65, 0.08, 1.0), emission_strength=2.6)
    mat_cyan_led = make_principled("CyanLED", (0.15, 0.92, 1.0, 1.0), emission_color=(0.15, 0.92, 1.0, 1.0), emission_strength=3.6)
    mat_task_light = make_principled("TaskLight", (0.92, 0.97, 1.0, 1.0), emission_color=(0.90, 0.96, 1.0, 1.0), emission_strength=6.0)
    mat_showroom_warm = make_principled("ShowroomGlow", (0.88, 0.94, 1.0, 1.0), emission_color=(0.88, 0.94, 1.0, 1.0), emission_strength=2.4)
    mat_glass = make_principled("SecurityGlass", (0.76, 0.92, 1.0, 1.0), metallic=0.0, roughness=0.05, transmission_weight=0.88, coat_weight=0.65)

    mat_poster_incident = make_image_material("PosterIncident", os.path.join(IMG_DIR, "poster_incident.png"))
    mat_poster_cleaner = make_image_material("PosterCleaner", os.path.join(IMG_DIR, "poster_cleaner.png"))

    cam_data = bpy.data.cameras.new("DepotCamera")
    cam_data.type = "PERSP"
    cam_data.lens = 52.0
    cam_data.sensor_fit = "HORIZONTAL"
    cam_data.sensor_width = 36.0
    cam_obj = bpy.data.objects.new("DepotCamera", cam_data)
    scene.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    cam_pos = Vector((0.0, -15.5, 6.6))
    cam_target = Vector((0.0, 2.2, 2.0))
    cam_obj.location = cam_pos
    cam_obj.rotation_euler = (cam_target - cam_pos).to_track_quat("-Z", "Y").to_euler()
    bpy.context.view_layer.update()

    lane0_z = 2.05
    lane1_z = 0.85
    lane0_y, actual_v0 = solve_lane_y_for_canvas_v(scene, cam_obj, 0.46, lane0_z, y_min=-10.0, y_max=7.0)
    lane1_y, actual_v1 = solve_lane_y_for_canvas_v(scene, cam_obj, 0.70, lane1_z, y_min=-12.0, y_max=6.0)
    print(f"CALIBRATED_LANE_0: y={lane0_y:.4f} z={lane0_z:.2f} -> canvas_v={actual_v0:.5f}")
    print(f"CALIBRATED_LANE_1: y={lane1_y:.4f} z={lane1_z:.2f} -> canvas_v={actual_v1:.5f}")
    assert abs(actual_v0 - 0.46) < 0.005
    assert abs(actual_v1 - 0.70) < 0.005

    # Floor & safety stripes
    add_box("DepotFloor", (32.0, 24.0, 0.4), (0.0, 2.0, -0.2), mat_epoxy_floor, base_col, bevel=0.0)
    add_box("FloorStripeRear", (26.0, 0.24, 0.02), (0.0, 5.2, 0.01), mat_orange, base_col, bevel=0.0)
    add_box("FloorStripeMid", (26.0, 0.16, 0.02), (0.0, 1.4, 0.01), mat_orange, base_col, bevel=0.0)

    # Walls & architectural ribs
    add_box("BackWallMain", (32.0, 0.6, 11.0), (0.0, 7.6, 5.2), mat_navy_wall, base_col, bevel=0.05)
    add_box("SideWallL", (0.8, 22.0, 11.0), (-11.6, 0.5, 5.2), mat_navy_frame, base_col, bevel=0.05, rot=(0, 0, math.radians(-8)))
    add_box("SideWallR", (0.8, 22.0, 11.0), (11.6, 0.5, 5.2), mat_navy_frame, base_col, bevel=0.05, rot=(0, 0, math.radians(8)))

    for cx in [-8.6, -2.6, 3.2, 8.8]:
        add_box(f"Pillar_{cx}", (0.75, 0.95, 10.5), (cx, 7.1, 5.0), mat_navy_frame, base_col, bevel=0.04)

    # Showroom glass security door bay with cheerful silhouette bot inside!
    add_box("ShowroomInteriorWall", (4.2, 0.4, 4.4), (6.0, 9.4, 2.8), mat_showroom_warm, base_col, bevel=0.0)
    add_box("ShowroomStripe", (4.0, 0.1, 0.25), (6.0, 9.0, 3.1), mat_orange, base_col, bevel=0.0)
    add_box("ShowroomPedestal", (1.3, 0.9, 0.75), (6.5, 8.4, 1.25), mat_navy_frame, base_col, bevel=0.03)
    add_box("ShowroomBotBody", (0.68, 0.58, 0.72), (6.5, 8.4, 2.15), mat_orange, base_col, bevel=0.10, rot=(0, 0, math.radians(-18)))
    add_box("ShowroomBotVisor", (0.50, 0.12, 0.26), (6.45, 8.08, 2.24), mat_dark_steel, base_col, bevel=0.03, rot=(0, 0, math.radians(-18)))
    add_box("ShowroomBotEyeL", (0.10, 0.06, 0.12), (6.34, 8.02, 2.25), mat_cyan_led, base_col, bevel=0.01)
    add_box("ShowroomBotEyeR", (0.10, 0.06, 0.12), (6.54, 8.08, 2.25), mat_cyan_led, base_col, bevel=0.01)
    add_box("ShowroomBotWaveArm", (0.14, 0.14, 0.48), (5.98, 8.32, 2.48), mat_steel, base_col, bevel=0.02, rot=(0, math.radians(32), 0))

    add_box("SecurityDoorPostL", (0.28, 0.48, 3.8), (4.2, 7.25, 2.15), mat_steel, base_col, bevel=0.025)
    add_box("SecurityDoorPostR", (0.28, 0.48, 3.8), (7.8, 7.25, 2.15), mat_steel, base_col, bevel=0.025)
    add_box("SecurityDoorTopBar", (3.88, 0.48, 0.28), (6.0, 7.25, 3.92), mat_steel, base_col, bevel=0.025)
    add_box("SecurityDoorGlass", (3.32, 0.06, 3.55), (6.0, 7.30, 2.10), mat_glass, base_col, bevel=0.01)
    add_box("SecurityDoorMullion", (0.12, 0.16, 3.55), (6.0, 7.26, 2.10), mat_steel, base_col, bevel=0.01)
    add_box("SecurityDoorPushBar", (1.4, 0.14, 0.11), (5.1, 7.18, 1.95), mat_orange, base_col, bevel=0.02)
    add_box("SecurityHeaderSign", (3.8, 0.25, 0.46), (6.0, 7.08, 4.35), mat_dark_steel, base_col, bevel=0.02)
    add_box("SecurityHeaderLED", (3.2, 0.08, 0.14), (6.0, 6.94, 4.35), mat_cyan_led, base_col, bevel=0.01)

    # Framed comedic posters
    add_box("PosterFrame_Incident", (2.15, 0.16, 2.75), (-5.5, 7.18, 3.55), mat_dark_steel, base_col, bevel=0.03)
    add_poster_quad("Poster_Incident", 1.88, 2.50, (-5.5, 7.06, 3.55), (0, 0, 0), mat_poster_incident, base_col)

    add_box("PosterFrame_Cleaner", (2.05, 0.16, 2.65), (0.3, 7.18, 3.58), mat_dark_steel, base_col, bevel=0.03)
    add_poster_quad("Poster_Cleaner", 1.80, 2.40, (0.3, 7.06, 3.58), (0, 0, 0), mat_poster_cleaner, base_col)

    # Two calibrated conveyor lanes with intake/return chutes
    build_conveyor("ConveyorTop", lane0_y, lane0_z, 23.0, mat_steel, mat_belt, mat_orange, mat_dark_steel, mat_amber, base_col)
    build_conveyor("ConveyorBottom", lane1_y, lane1_z, 24.5, mat_steel, mat_belt, mat_orange, mat_dark_steel, mat_amber, base_col)

    # Overhead cool white task lights
    for lx in [-5.8, 0.0, 5.8]:
        add_box(f"TaskLampHousing_{lx}", (3.4, 0.65, 0.26), (lx, 2.8, 6.8), mat_dark_steel, base_col, bevel=0.03)
        add_box(f"TaskLampTube_{lx}", (3.1, 0.36, 0.10), (lx, 2.8, 6.66), mat_task_light, base_col, bevel=0.01)

    # Foreground framing (strictly outer top/bottom edges)
    fg_top_z = 5.45
    fg_bot_z = 0.08
    fg_top_y, fg_top_v = solve_lane_y_for_canvas_v(scene, cam_obj, 0.035, fg_top_z, y_min=-12.0, y_max=6.0)
    fg_bot_y, fg_bot_v = solve_lane_y_for_canvas_v(scene, cam_obj, 0.965, fg_bot_z, y_min=-12.0, y_max=6.0)

    add_box("FG_TopGantry", (26.0, 0.75, 0.65), (0.0, fg_top_y, fg_top_z + 0.16), mat_navy_frame, fg_col, bevel=0.05)
    add_box("FG_TopOrangeTrim", (24.0, 0.20, 0.12), (0.0, fg_top_y - 0.35, fg_top_z - 0.14), mat_orange, fg_col, bevel=0.02)
    add_box("FG_BottomChuteLip", (26.0, 0.85, 0.45), (0.0, fg_bot_y, fg_bot_z - 0.18), mat_navy_frame, fg_col, bevel=0.05)
    add_box("FG_BottomSteelTrim", (25.0, 0.30, 0.14), (0.0, fg_bot_y + 0.30, fg_bot_z + 0.02), mat_steel, fg_col, bevel=0.02)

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

    add_area_light("OverheadKeyL", (-5.5, 1.5, 7.8), (-4.0, 2.2, 1.2), energy=980.0, size=4.2, color=(0.95, 0.98, 1.0))
    add_area_light("OverheadKeyR", (5.5, 1.5, 7.8), (4.0, 2.2, 1.2), energy=980.0, size=4.2, color=(0.95, 0.98, 1.0))
    add_area_light("ShowroomWarmFill", (6.0, 8.6, 3.8), (6.0, 8.2, 1.6), energy=560.0, size=2.4, color=(1.0, 0.90, 0.74))
    add_area_light("FrontFill", (0.0, -10.5, 5.5), (0.0, 2.5, 2.2), energy=520.0, size=5.5, color=(0.76, 0.88, 1.0))

    world = bpy.data.worlds.new("DepotWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    bg.inputs["Color"].default_value = (0.03, 0.05, 0.11, 1.0)
    bg.inputs["Strength"].default_value = 0.75

    scene.render.engine = "CYCLES"
    scene.cycles.samples = 160
    scene.cycles.use_denoising = True
    scene.cycles.pixel_filter_type = "BLACKMAN_HARRIS"
    scene.cycles.filter_width = 1.1
    scene.render.resolution_x = 1920
    scene.render.resolution_y = 1080
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.view_settings.view_transform = "AgX"

    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(BLEND_DIR, "depot_arena.blend"))

    fg_only = "--fg-only" in sys.argv
    if not fg_only:
        fg_col.hide_render = True
        base_col.hide_render = False
        scene.render.film_transparent = False
        scene.render.filepath = os.path.join(OUT_ASSETS, "arena_base.png")
        bpy.ops.render.render(write_still=True)

    fg_col.hide_render = False
    base_layer = bpy.context.view_layer.layer_collection.children.get("ArenaBase")
    if base_layer is not None:
        base_layer.holdout = True
    else:
        base_col.hide_render = True
    scene.render.film_transparent = True
    scene.render.filepath = os.path.join(OUT_ASSETS, "arena_fg.png")
    bpy.ops.render.render(write_still=True)

    print("ARENA_OPTIX_COMPLETE")


if __name__ == "__main__":
    build_arena()
