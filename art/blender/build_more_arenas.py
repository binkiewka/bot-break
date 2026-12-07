import math
import os
import sys
import bpy
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Matrix, Vector

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
ROOT_DIR = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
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


def add_cone(name, radius1, radius2, depth, location, rot, mat, collection, segments=8):
    bpy.ops.mesh.primitive_cone_add(
        vertices=segments,
        radius1=radius1,
        radius2=radius2,
        depth=depth,
        location=location,
        rotation=rot,
    )
    obj = bpy.context.active_object
    obj.name = name
    obj.data.materials.append(mat)
    for p in obj.data.polygons:
        p.use_smooth = True
    for col in list(obj.users_collection):
        col.objects.unlink(obj)
    collection.objects.link(obj)
    return obj


def add_sphere(name, radius, location, scale, mat, collection, segments=32, rings=20):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=segments, ring_count=rings, radius=radius, location=location)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = scale
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    obj.data.materials.append(mat)
    for p in obj.data.polygons:
        p.use_smooth = True
    for col in list(obj.users_collection):
        col.objects.unlink(obj)
    collection.objects.link(obj)
    return obj


def add_torus(name, major_radius, minor_radius, location, rot, mat, collection, major_seg=40, minor_seg=14):
    bpy.ops.mesh.primitive_torus_add(
        major_segments=major_seg,
        minor_segments=minor_seg,
        major_radius=major_radius,
        minor_radius=minor_radius,
        location=location,
        rotation=rot,
    )
    obj = bpy.context.active_object
    obj.name = name
    obj.data.materials.append(mat)
    for p in obj.data.polygons:
        p.use_smooth = True
    for col in list(obj.users_collection):
        col.objects.unlink(obj)
    collection.objects.link(obj)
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


def solve_world_x_for_canvas_u(scene, cam_obj, target_canvas_u, y_val, z_val, x_min=-10.0, x_max=10.0):
    lo, hi = x_min, x_max
    for _ in range(48):
        mid = 0.5 * (lo + hi)
        ndc = world_to_camera_view(scene, cam_obj, Vector((mid, y_val, z_val)))
        if ndc.x < target_canvas_u:
            lo = mid
        else:
            hi = mid
    mid = 0.5 * (lo + hi)
    ndc = world_to_camera_view(scene, cam_obj, Vector((mid, y_val, z_val)))
    return mid, ndc.x


def setup_base_camera(scene):
    cam_data = bpy.data.cameras.new("ArenaCamera")
    cam_data.type = "PERSP"
    cam_data.lens = 52.0
    cam_data.sensor_fit = "HORIZONTAL"
    cam_data.sensor_width = 36.0
    cam_obj = bpy.data.objects.new("ArenaCamera", cam_data)
    scene.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    cam_pos = Vector((0.0, -15.5, 6.6))
    cam_target = Vector((0.0, 2.2, 2.0))
    cam_obj.location = cam_pos
    cam_obj.rotation_euler = (cam_target - cam_pos).to_track_quat("-Z", "Y").to_euler()
    bpy.context.view_layer.update()

    fg_top_z = 5.45
    fg_bot_z = 0.08
    fg_top_y, _ = solve_lane_y_for_canvas_v(scene, cam_obj, 0.035, fg_top_z, y_min=-12.0, y_max=6.0)
    fg_bot_y, _ = solve_lane_y_for_canvas_v(scene, cam_obj, 0.965, fg_bot_z, y_min=-12.0, y_max=6.0)
    return cam_obj, fg_top_y, fg_top_z, fg_bot_y, fg_bot_z


def build_conveyor(name_prefix, y_center, z_top, length_x, mat_rail, mat_belt, mat_trim, mat_dark, mat_beacon, col, hood_height=1.55):
    add_box(f"{name_prefix}_Beam", (length_x, 1.56, 0.32), (0.0, y_center, z_top - 0.20), mat_dark, col, bevel=0.035)
    add_box(f"{name_prefix}_FrontRail", (length_x, 0.14, 0.22), (0.0, y_center - 0.81, z_top - 0.02), mat_rail, col, bevel=0.03)
    add_box(f"{name_prefix}_BackRail", (length_x, 0.14, 0.22), (0.0, y_center + 0.81, z_top - 0.02), mat_rail, col, bevel=0.03)
    add_box(f"{name_prefix}_Belt", (length_x - 0.2, 1.40, 0.09), (0.0, y_center, z_top - 0.045), mat_belt, col, bevel=0.01)

    rib_count = 18
    for i in range(rib_count):
        rx = -length_x * 0.45 + (i / (rib_count - 1)) * (length_x * 0.90)
        add_box(f"{name_prefix}_Rib_{i}", (0.08, 1.36, 0.025), (rx, y_center, z_top + 0.004), mat_dark, col, bevel=0.005)
        if i % 2 == 0:
            add_box(f"{name_prefix}_TrimTab_{i}", (0.30, 0.06, 0.09), (rx, y_center - 0.86, z_top - 0.01), mat_trim, col, bevel=0.01)
            add_box(f"{name_prefix}_Bolt_{i}", (0.06, 0.04, 0.06), (rx + 0.35, y_center - 0.87, z_top - 0.01), mat_rail, col, bevel=0.008)

    for side, sx in [("L", -length_x * 0.43), ("R", length_x * 0.43)]:
        add_box(f"{name_prefix}_ChuteHood_{side}", (1.28, 1.85, hood_height), (sx, y_center, z_top + hood_height * 0.52), mat_dark, col, bevel=0.05)
        add_box(f"{name_prefix}_ChuteTrim_{side}", (1.33, 1.90, 0.14), (sx, y_center, z_top + hood_height * 0.98), mat_trim, col, bevel=0.02)
        add_box(f"{name_prefix}_ChuteBeacon_{side}", (0.22, 0.22, 0.16), (sx, y_center - 0.62, z_top + hood_height + 0.12), mat_beacon, col, bevel=0.03)

    for sx in [-7.8, -2.6, 2.6, 7.8]:
        leg_h = z_top - 0.28
        if leg_h > 0.1:
            add_box(f"{name_prefix}_Leg_{sx}", (0.36, 1.08, leg_h), (sx, y_center, leg_h * 0.5), mat_dark, col, bevel=0.025)


def add_area_light(scene, name, loc, target_pt, energy, size, color=(1, 1, 1)):
    ld = bpy.data.lights.new(name=name, type="AREA")
    ld.energy = energy
    ld.size = size
    ld.color = color
    lo = bpy.data.objects.new(name, ld)
    scene.collection.objects.link(lo)
    lo.location = loc
    lo.rotation_euler = (Vector(target_pt) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    return lo


def unproject_uv_at_cam_depth(scene, cam_obj, u, v, d_cam):
    mat = cam_obj.matrix_world.to_3x3()
    right = (mat @ Vector((1.0, 0.0, 0.0))).normalized()
    up = (mat @ Vector((0.0, 1.0, 0.0))).normalized()
    fwd = (-(mat @ Vector((0.0, 0.0, 1.0)))).normalized()
    tan_x = 0.5 * cam_obj.data.sensor_width / cam_obj.data.lens
    tan_y = tan_x * (1080.0 / 1920.0)
    x_cam = (u - 0.5) * 2.0 * tan_x
    y_cam = (0.5 - v) * 2.0 * tan_y
    return cam_obj.location + d_cam * (fwd + right * x_cam + up * y_cam)


def build_sloped_conveyor(
    scene,
    cam_obj,
    name_prefix,
    y_start,
    y_end,
    d_cam,
    mat_rail,
    mat_belt,
    mat_trim,
    mat_dark,
    mat_beacon,
    col,
    u_min=-0.06,
    u_max=1.06,
    with_under_shield=False,
):
    v0 = y_start + (y_end - y_start) * u_min
    v1 = y_start + (y_end - y_start) * u_max
    p0 = unproject_uv_at_cam_depth(scene, cam_obj, u_min, v0, d_cam)
    p1 = unproject_uv_at_cam_depth(scene, cam_obj, u_max, v1, d_cam)

    for tu in (0.15, 0.50, 0.85):
        t_frac = (tu - u_min) / (u_max - u_min)
        tp = p0.lerp(p1, t_frac)
        ndc = world_to_camera_view(scene, cam_obj, tp)
        exp_v = y_start + (y_end - y_start) * tu
        assert abs(ndc.x - tu) < 0.002 and abs((1.0 - ndc.y) - exp_v) < 0.002

    axis_x = (p1 - p0).normalized()
    axis_y = Vector((0.0, 0.0, 1.0)).cross(axis_x).normalized()
    axis_z = axis_x.cross(axis_y).normalized()
    rot_mat = Matrix((axis_x, axis_y, axis_z)).transposed()
    rot_euler = rot_mat.to_euler()
    p_mid = 0.5 * (p0 + p1)
    length_x = (p1 - p0).length

    root = bpy.data.objects.new(f"{name_prefix}_Root", None)
    scene.collection.objects.link(root)
    for c in list(root.users_collection):
        c.objects.unlink(root)
    col.objects.link(root)
    root.location = p_mid
    root.rotation_euler = rot_euler

    def local_box(bname, size, loc, bmat, bevel=0.03):
        obj = add_box(f"{name_prefix}_{bname}", size, loc, bmat, col, bevel=bevel)
        obj.parent = root
        return obj

    local_box("Beam", (length_x, 1.56, 0.34), (0.0, 0.0, -0.21), mat_dark, 0.035)
    local_box("FrontRail", (length_x, 0.14, 0.24), (0.0, -0.80, -0.02), mat_rail, 0.03)
    local_box("BackRail", (length_x, 0.14, 0.24), (0.0, 0.80, -0.02), mat_rail, 0.03)
    local_box("Belt", (length_x - 0.1, 1.40, 0.09), (0.0, 0.0, -0.045), mat_belt, 0.01)

    rib_count = 18
    for i in range(rib_count):
        rx = -length_x * 0.45 + (i / (rib_count - 1)) * (length_x * 0.90)
        local_box(f"Rib_{i}", (0.08, 1.36, 0.025), (rx, 0.0, 0.004), mat_dark, 0.005)
        if i % 2 == 0:
            local_box(f"TrimTab_{i}", (0.30, 0.06, 0.10), (rx, -0.85, -0.01), mat_trim, 0.01)

    if with_under_shield:
        local_box("BridgeDeck", (3.65, 1.82, 0.62), (0.0, -0.04, -0.34), mat_dark, 0.05)
        local_box("BridgeRimTop", (3.72, 1.88, 0.14), (0.0, -0.06, -0.02), mat_rail, 0.02)
        local_box("BridgeTrimGlow", (3.45, 0.12, 0.14), (0.0, -0.96, -0.34), mat_beacon, 0.02)

    for eu in (0.06, 0.94):
        ev = y_start + (y_end - y_start) * eu
        ep = unproject_uv_at_cam_depth(scene, cam_obj, eu, ev, d_cam)
        if ep.z > 0.35:
            add_box(f"{name_prefix}_Pier_{eu:.2f}", (0.42, 1.15, ep.z - 0.15), (ep.x, ep.y, (ep.z - 0.15) * 0.5), mat_dark, col, bevel=0.03)


def build_tunnel_hood_at_depth(
    scene,
    cam_obj,
    name_prefix,
    u_min,
    u_max,
    y_belt,
    d_cam,
    mat_shell,
    mat_trim,
    mat_glow,
    col,
):
    p_l = unproject_uv_at_cam_depth(scene, cam_obj, u_min, y_belt, d_cam)
    p_r = unproject_uv_at_cam_depth(scene, cam_obj, u_max, y_belt, d_cam)
    cx = 0.5 * (p_l.x + p_r.x)
    cy = p_l.y
    cz = p_l.z
    span_w = abs(p_r.x - p_l.x) + 0.12
    tunnel_h = 1.95
    center_z = cz + 0.68

    add_box(f"{name_prefix}_Roof", (span_w, 1.92, 0.22), (cx, cy - 0.08, center_z + tunnel_h * 0.45), mat_trim, col, bevel=0.04)
    add_box(f"{name_prefix}_FrontFascia", (span_w, 0.22, tunnel_h), (cx, cy - 0.96, center_z), mat_shell, col, bevel=0.05)
    add_box(f"{name_prefix}_BackWall", (span_w, 0.20, tunnel_h), (cx, cy + 0.88, center_z), mat_shell, col, bevel=0.04)
    add_box(f"{name_prefix}_FasciaStripe", (span_w - 0.18, 0.08, 0.14), (cx, cy - 1.07, center_z + 0.36), mat_glow, col, bevel=0.015)
    add_box(f"{name_prefix}_LowerTrim", (span_w - 0.10, 0.10, 0.16), (cx, cy - 1.05, center_z - 0.52), mat_trim, col, bevel=0.02)
    for side, sx in [("L", p_l.x), ("R", p_r.x)]:
        add_box(f"{name_prefix}_ArchCol_{side}", (0.24, 1.98, tunnel_h + 0.06), (sx, cy - 0.06, center_z), mat_trim, col, bevel=0.03)
        add_box(f"{name_prefix}_ArchBeacon_{side}", (0.12, 0.26, tunnel_h * 0.72), (sx, cy - 0.98, center_z + 0.10), mat_glow, col, bevel=0.02)


def configure_and_render_3layer(scene, base_col, mid_col, fg_col, blend_name, out_base, out_mid, out_fg):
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

    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(BLEND_DIR, blend_name))

    base_layer = bpy.context.view_layer.layer_collection.children.get("ArenaBase")
    mid_layer = bpy.context.view_layer.layer_collection.children.get("ArenaMid")
    fg_layer = bpy.context.view_layer.layer_collection.children.get("ArenaForeground")

    if base_layer:
        base_layer.holdout = False
    if mid_layer:
        mid_layer.holdout = False
    if fg_layer:
        fg_layer.holdout = False
    base_col.hide_render = False
    mid_col.hide_render = True
    fg_col.hide_render = True
    scene.render.film_transparent = False
    scene.render.filepath = os.path.join(OUT_ASSETS, out_base)
    bpy.ops.render.render(write_still=True)

    base_col.hide_render = False
    if base_layer:
        base_layer.holdout = True
    mid_col.hide_render = False
    if mid_layer:
        mid_layer.holdout = False
    fg_col.hide_render = True
    scene.render.film_transparent = True
    scene.render.filepath = os.path.join(OUT_ASSETS, out_mid)
    bpy.ops.render.render(write_still=True)

    base_col.hide_render = False
    mid_col.hide_render = False
    if base_layer:
        base_layer.holdout = True
    if mid_layer:
        mid_layer.holdout = True
    fg_col.hide_render = False
    scene.render.film_transparent = True
    scene.render.filepath = os.path.join(OUT_ASSETS, out_fg)
    bpy.ops.render.render(write_still=True)


# =========================================================================
# 4. CYBER NEON LAB (`neon`) — Top Rail + 3D X-Crossing Diagonal Interchange
# =========================================================================
def build_neon_arena():
    clear_scene()
    scene = bpy.context.scene
    enable_optix_gpu(scene)

    base_col = bpy.data.collections.new("ArenaBase")
    mid_col = bpy.data.collections.new("ArenaMid")
    fg_col = bpy.data.collections.new("ArenaForeground")
    scene.collection.children.link(base_col)
    scene.collection.children.link(mid_col)
    scene.collection.children.link(fg_col)

    mat_wall = make_principled("NeonWall", (0.04, 0.04, 0.085, 1.0), metallic=0.28, roughness=0.25, coat_weight=0.45)
    mat_floor = make_principled("NeonEpoxyFloor", (0.025, 0.028, 0.058, 1.0), metallic=0.18, roughness=0.07, coat_weight=0.85, coat_roughness=0.02)
    mat_chrome = make_principled("DarkChrome", (0.42, 0.46, 0.56, 1.0), metallic=0.95, roughness=0.16)
    mat_rack = make_principled("ServerRack", (0.035, 0.038, 0.06, 1.0), metallic=0.78, roughness=0.28)
    mat_belt = make_principled("NeonBelt", (0.032, 0.035, 0.055, 1.0), metallic=0.20, roughness=0.42)
    mat_magenta = make_principled("NeonMagenta", (0.95, 0.14, 0.88, 1.0), roughness=0.14, emission_color=(0.95, 0.14, 0.88, 1.0), emission_strength=3.6)
    mat_cyan = make_principled("NeonCyan", (0.05, 0.92, 1.0, 1.0), roughness=0.12, emission_color=(0.05, 0.92, 1.0, 1.0), emission_strength=3.8)
    mat_portal_core = make_principled("QuantumCore", (0.28, 0.10, 0.65, 1.0), roughness=0.08, transmission_weight=0.55, emission_color=(0.42, 0.16, 0.96, 1.0), emission_strength=1.45)
    mat_task_led = make_principled("NeonTaskLight", (0.86, 0.95, 1.0, 1.0), emission_color=(0.86, 0.95, 1.0, 1.0), emission_strength=5.6)

    cam_obj, fg_top_y, fg_top_z, fg_bot_y, fg_bot_z = setup_base_camera(scene)

    add_box("NeonFloor", (32.0, 24.0, 0.4), (0.0, 2.0, -0.2), mat_floor, base_col, bevel=0.0)
    add_box("NeonGridRear", (26.0, 0.14, 0.02), (0.0, 5.2, 0.01), mat_magenta, base_col, bevel=0.0)
    add_box("NeonGridMid", (26.0, 0.12, 0.02), (0.0, 1.4, 0.01), mat_cyan, base_col, bevel=0.0)

    add_box("BackWall", (32.0, 0.6, 11.0), (0.0, 7.6, 5.2), mat_wall, base_col, bevel=0.05)
    add_box("SideWallL", (0.8, 22.0, 11.0), (-11.6, 0.5, 5.2), mat_rack, base_col, bevel=0.05, rot=(0, 0, math.radians(-8)))
    add_box("SideWallR", (0.8, 22.0, 11.0), (11.6, 0.5, 5.2), mat_rack, base_col, bevel=0.05, rot=(0, 0, math.radians(8)))

    for idx, px in enumerate([-8.6, -5.4, 5.4, 8.6]):
        add_box(f"ServerRack_{px}", (1.75, 0.85, 8.6), (px, 7.0, 4.3), mat_rack, base_col, bevel=0.04)
        add_box(f"RackFrame_{px}", (1.82, 0.14, 8.7), (px, 6.58, 4.3), mat_chrome, base_col, bevel=0.02)
        led_mat = mat_cyan if idx % 2 == 0 else mat_magenta
        for r_z in [2.2, 3.3, 4.4, 5.5]:
            add_box(f"RackBlade_{px}_{r_z}", (1.28, 0.08, 0.09), (px, 6.50, r_z), led_mat, base_col, bevel=0.008)

    gate_y = 6.20
    gate_z = 3.95
    add_cyl("QuantumGateOuter", 2.35, 0.58, (0.0, gate_y, gate_z), (math.radians(90), math.radians(30), 0), mat_rack, base_col, segments=6, bevel=0.04)
    add_torus("QuantumGateMagentaRing", 2.08, 0.09, (0.0, gate_y - 0.25, gate_z), (math.radians(90), 0, 0), mat_magenta, base_col, major_seg=48)
    add_torus("QuantumGateCyanRing", 1.56, 0.08, (0.0, gate_y - 0.28, gate_z), (math.radians(90), 0, 0), mat_cyan, base_col, major_seg=40)
    add_cyl("QuantumGateField", 1.48, 0.08, (0.0, gate_y - 0.22, gate_z), (math.radians(90), 0, 0), mat_portal_core, base_col, segments=32, bevel=0.01)

    # Lane 0 (top v=0.33, d=19.6) + Lane 1 (lower '\' v=0.48->0.78, d=18.2) in Base; Lane 2 (upper '/' v=0.78->0.48, d=15.6) in Mid!
    build_sloped_conveyor(scene, cam_obj, "NeonTopFlat", 0.33, 0.33, 19.6, mat_chrome, mat_belt, mat_magenta, mat_rack, mat_cyan, base_col)
    build_sloped_conveyor(scene, cam_obj, "NeonDiagLow", 0.48, 0.78, 18.2, mat_chrome, mat_belt, mat_cyan, mat_rack, mat_magenta, base_col)
    build_sloped_conveyor(scene, cam_obj, "NeonDiagCrossOver", 0.78, 0.48, 15.6, mat_chrome, mat_belt, mat_magenta, mat_rack, mat_cyan, mid_col, with_under_shield=True)

    for lx in [-5.8, 0.0, 5.8]:
        add_box(f"TaskLampHousing_{lx}", (3.4, 0.65, 0.26), (lx, 2.8, 6.9), mat_rack, base_col, bevel=0.03)
        add_box(f"TaskLampTube_{lx}", (3.1, 0.34, 0.10), (lx, 2.8, 6.76), mat_task_led, base_col, bevel=0.01)

    add_box("FG_TopGantry", (26.0, 0.75, 0.65), (0.0, fg_top_y, fg_top_z + 0.16), mat_rack, fg_col, bevel=0.05)
    add_box("FG_TopNeonTrim", (24.0, 0.20, 0.12), (0.0, fg_top_y - 0.35, fg_top_z - 0.14), mat_magenta, fg_col, bevel=0.02)
    add_box("FG_BottomChuteLip", (26.0, 0.85, 0.45), (0.0, fg_bot_y, fg_bot_z - 0.18), mat_rack, fg_col, bevel=0.05)
    add_box("FG_BottomChromeTrim", (25.0, 0.30, 0.14), (0.0, fg_bot_y + 0.30, fg_bot_z + 0.02), mat_chrome, fg_col, bevel=0.02)

    add_area_light(scene, "NeonKeyL", (-5.5, 1.5, 7.8), (-4.0, 2.2, 1.2), 920.0, 4.4, (0.78, 0.90, 1.0))
    add_area_light(scene, "NeonKeyR", (5.5, 1.5, 7.8), (4.0, 2.2, 1.2), 920.0, 4.4, (0.94, 0.80, 1.0))
    add_area_light(scene, "NeonFrontFill", (0.0, -10.5, 5.5), (0.0, 2.5, 2.2), 520.0, 5.5, (0.82, 0.88, 1.0))

    world = bpy.data.worlds.new("NeonWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    bg.inputs["Color"].default_value = (0.025, 0.022, 0.06, 1.0)
    bg.inputs["Strength"].default_value = 0.75

    configure_and_render_3layer(scene, base_col, mid_col, fg_col, "neon_arena.blend", "arena_neon_base.png", "arena_neon_mid.png", "arena_neon_fg.png")
    print("NEON_ARENA_COMPLETE")


# =========================================================================
# 5. BIO-DOME NURSERY (`greenhouse`) — Ivy Pergola Tunnel + Sloped Ramp
# =========================================================================
def build_greenhouse_arena():
    clear_scene()
    scene = bpy.context.scene
    enable_optix_gpu(scene)

    base_col = bpy.data.collections.new("ArenaBase")
    mid_col = bpy.data.collections.new("ArenaMid")
    fg_col = bpy.data.collections.new("ArenaForeground")
    scene.collection.children.link(base_col)
    scene.collection.children.link(mid_col)
    scene.collection.children.link(fg_col)

    mat_slate = make_principled("BioSlate", (0.045, 0.062, 0.072, 1.0), metallic=0.18, roughness=0.18, coat_weight=0.45)
    mat_anthracite = make_principled("BioAnthracite", (0.05, 0.068, 0.078, 1.0), metallic=0.72, roughness=0.28)
    mat_copper = make_principled("BioCopper", (0.80, 0.44, 0.22, 1.0), metallic=0.92, roughness=0.24)
    mat_glass = make_principled("BioGlassDome", (0.06, 0.16, 0.24, 1.0), metallic=0.05, roughness=0.08, coat_weight=0.80, emission_color=(0.04, 0.15, 0.24, 1.0), emission_strength=0.42)
    mat_belt = make_principled("GardenBelt", (0.055, 0.072, 0.065, 1.0), metallic=0.12, roughness=0.48)
    mat_leaf_dark = make_principled("FoliageEmerald", (0.08, 0.46, 0.24, 1.0), roughness=0.28, coat_weight=0.35)
    mat_leaf_mint = make_principled("FoliageMint", (0.16, 0.72, 0.40, 1.0), roughness=0.24, coat_weight=0.35)
    mat_grow_amber = make_principled("GrowLampAmber", (1.0, 0.72, 0.28, 1.0), emission_color=(1.0, 0.72, 0.28, 1.0), emission_strength=4.6)
    mat_hydro_mint = make_principled("HydroMintGlow", (0.20, 0.95, 0.62, 1.0), emission_color=(0.20, 0.95, 0.62, 1.0), emission_strength=2.8)

    cam_obj, fg_top_y, fg_top_z, fg_bot_y, fg_bot_z = setup_base_camera(scene)

    add_box("BioFloor", (32.0, 24.0, 0.4), (0.0, 2.0, -0.2), mat_slate, base_col, bevel=0.0)
    add_box("FloorCopperTrim", (26.0, 0.20, 0.02), (0.0, 4.8, 0.01), mat_copper, base_col, bevel=0.0)

    add_box("SkyBackdrop", (34.0, 0.4, 13.0), (0.0, 8.2, 5.8), mat_glass, base_col, bevel=0.0)
    add_box("LowerBrickBase", (32.0, 0.8, 2.6), (0.0, 7.5, 1.3), mat_slate, base_col, bevel=0.04)
    add_box("SideWallL", (0.8, 22.0, 11.0), (-11.8, 0.5, 5.2), mat_anthracite, base_col, bevel=0.05, rot=(0, 0, math.radians(-8)))
    add_box("SideWallR", (0.8, 22.0, 11.0), (11.8, 0.5, 5.2), mat_anthracite, base_col, bevel=0.05, rot=(0, 0, math.radians(8)))

    for px in [-9.0, -4.5, 0.0, 4.5, 9.0]:
        add_box(f"DomeRib_{px}", (0.42, 0.55, 10.5), (px, 7.45, 5.2), mat_anthracite, base_col, bevel=0.03)
    for hz in [3.2, 5.4, 7.4]:
        add_box(f"DomeMullion_{hz}", (28.0, 0.35, 0.24), (0.0, 7.5, hz), mat_anthracite, base_col, bevel=0.02)

    for idx, px in enumerate([-7.2, -2.4, 2.4, 7.2]):
        add_box(f"PlanterTrough_{px}", (3.2, 1.1, 1.05), (px, 6.2, 0.52), mat_copper, base_col, bevel=0.04)
        add_cyl(f"HydroTube_{px}", 0.14, 3.0, (px, 6.5, 2.8), (0, 0, 0), mat_hydro_mint, base_col, segments=20, bevel=0.01)
        for j, ox in enumerate([-0.9, -0.3, 0.3, 0.9]):
            h = 1.65 + ((idx + j) % 3) * 0.45
            tilt = (j - 1.5) * 0.14
            lmat = mat_leaf_mint if (idx + j) % 2 == 0 else mat_leaf_dark
            add_cone(f"Frond_{px}_{j}", 0.42, 0.04, h, (px + ox, 6.1, 1.05 + h * 0.45), (0.12, tilt, 0.2 * j), lmat, base_col, segments=6)

    # Lane 0 (low flat v=0.75, d=17.8) + Ivy Pergola Tunnel [0.28, 0.52] & Sloped Sun-Terrace Ramp (v=0.48->0.66, d=15.8) in Mid!
    build_sloped_conveyor(scene, cam_obj, "BioLowTrack", 0.75, 0.75, 17.8, mat_copper, mat_belt, mat_hydro_mint, mat_anthracite, mat_grow_amber, base_col)
    build_tunnel_hood_at_depth(scene, cam_obj, "BioIvyPergola", 0.28, 0.52, 0.75, 17.8, mat_leaf_dark, mat_copper, mat_hydro_mint, mid_col)
    build_sloped_conveyor(scene, cam_obj, "BioTerraceRamp", 0.48, 0.66, 15.8, mat_copper, mat_belt, mat_hydro_mint, mat_anthracite, mat_grow_amber, mid_col)

    for lx in [-5.8, 0.0, 5.8]:
        add_box(f"GrowHousing_{lx}", (3.4, 0.65, 0.26), (lx, 2.8, 6.9), mat_anthracite, base_col, bevel=0.03)
        add_box(f"GrowTube_{lx}", (3.1, 0.34, 0.10), (lx, 2.8, 6.76), mat_grow_amber, base_col, bevel=0.01)

    add_box("FG_TopGantry", (26.0, 0.75, 0.65), (0.0, fg_top_y, fg_top_z + 0.16), mat_anthracite, fg_col, bevel=0.05)
    add_box("FG_TopCopperTrim", (24.0, 0.20, 0.12), (0.0, fg_top_y - 0.35, fg_top_z - 0.14), mat_copper, fg_col, bevel=0.02)
    add_box("FG_BottomChuteLip", (26.0, 0.85, 0.45), (0.0, fg_bot_y, fg_bot_z - 0.18), mat_anthracite, fg_col, bevel=0.05)
    add_box("FG_BottomMintTrim", (25.0, 0.30, 0.14), (0.0, fg_bot_y + 0.30, fg_bot_z + 0.02), mat_hydro_mint, fg_col, bevel=0.02)

    add_area_light(scene, "BioKeyL", (-5.5, 1.5, 7.8), (-4.0, 2.2, 1.2), 920.0, 4.4, (1.0, 0.93, 0.82))
    add_area_light(scene, "BioKeyR", (5.5, 1.5, 7.8), (4.0, 2.2, 1.2), 920.0, 4.4, (0.84, 1.0, 0.90))
    add_area_light(scene, "BioFrontFill", (0.0, -10.5, 5.5), (0.0, 2.5, 2.2), 540.0, 5.5, (0.85, 0.94, 0.98))

    world = bpy.data.worlds.new("BioWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    bg.inputs["Color"].default_value = (0.03, 0.09, 0.13, 1.0)
    bg.inputs["Strength"].default_value = 0.85

    configure_and_render_3layer(scene, base_col, mid_col, fg_col, "greenhouse_arena.blend", "arena_greenhouse_base.png", "arena_greenhouse_mid.png", "arena_greenhouse_fg.png")
    print("GREENHOUSE_ARENA_COMPLETE")


# =========================================================================
# 6. ORBITAL CARGO DECK (`orbital`) — 3D X-Crossing Mag-Bridges + Airlocks
# =========================================================================
def build_orbital_arena():
    clear_scene()
    scene = bpy.context.scene
    enable_optix_gpu(scene)

    base_col = bpy.data.collections.new("ArenaBase")
    mid_col = bpy.data.collections.new("ArenaMid")
    fg_col = bpy.data.collections.new("ArenaForeground")
    scene.collection.children.link(base_col)
    scene.collection.children.link(mid_col)
    scene.collection.children.link(fg_col)

    mat_hull = make_principled("OrbitalHull", (0.052, 0.064, 0.088, 1.0), metallic=0.68, roughness=0.30)
    mat_dark_hull = make_principled("OrbitalDark", (0.025, 0.032, 0.048, 1.0), metallic=0.80, roughness=0.34)
    mat_titanium = make_principled("Titanium", (0.68, 0.74, 0.82, 1.0), metallic=0.94, roughness=0.20)
    mat_deck = make_principled("OrbitalDeck", (0.035, 0.042, 0.062, 1.0), metallic=0.28, roughness=0.14, coat_weight=0.55)
    mat_belt = make_principled("MagBelt", (0.042, 0.052, 0.078, 1.0), metallic=0.24, roughness=0.40)
    mat_space = make_principled("DeepSpace", (0.008, 0.012, 0.026, 1.0), roughness=0.90)
    mat_planet = make_principled("TealPlanet", (0.08, 0.42, 0.56, 1.0), roughness=0.45, emission_color=(0.06, 0.36, 0.48, 1.0), emission_strength=0.48)
    mat_star = make_principled("StarBead", (0.94, 0.97, 1.0, 1.0), emission_color=(0.94, 0.97, 1.0, 1.0), emission_strength=6.0)
    mat_plasma_cyan = make_principled("PlasmaCyan", (0.08, 0.90, 1.0, 1.0), emission_color=(0.08, 0.90, 1.0, 1.0), emission_strength=3.8)
    mat_amber = make_principled("AirlockAmber", (1.0, 0.66, 0.14, 1.0), emission_color=(1.0, 0.66, 0.14, 1.0), emission_strength=3.4)

    cam_obj, fg_top_y, fg_top_z, fg_bot_y, fg_bot_z = setup_base_camera(scene)

    add_box("OrbitalDeck", (32.0, 24.0, 0.4), (0.0, 2.0, -0.2), mat_deck, base_col, bevel=0.0)
    add_box("DeckMagStripe", (26.0, 0.18, 0.02), (0.0, 1.4, 0.01), mat_plasma_cyan, base_col, bevel=0.0)

    add_box("StarVoid", (52.0, 0.5, 22.0), (0.0, 20.0, 6.2), mat_space, base_col, bevel=0.0)
    add_sphere("PlanetLimb", 6.4, (4.2, 16.8, 2.4), (1.0, 1.0, 1.0), mat_planet, base_col, segments=48, rings=32)
    star_coords = [
        (-8.4, 7.6), (-6.8, 8.4), (-5.0, 6.9), (-2.9, 8.6), (-1.1, 7.3),
        (1.4, 8.5), (5.2, 8.8), (-9.6, 6.0), (-6.3, 5.4), (-2.2, 6.1),
        (-4.2, 7.9), (-7.8, 6.4), (0.4, 6.4), (-0.4, 8.2),
    ]
    for si, (sx, sz) in enumerate(star_coords):
        add_sphere(f"Star_{si}", 0.055 if si % 2 == 0 else 0.036, (sx, 17.5, sz), (1, 1, 1), mat_star, base_col, segments=10, rings=8)

    add_box("LowerBulkhead", (32.0, 0.7, 3.8), (0.0, 7.5, 1.9), mat_hull, base_col, bevel=0.05)
    add_box("UpperHeader", (32.0, 0.7, 2.6), (0.0, 7.5, 8.6), mat_hull, base_col, bevel=0.05)
    add_box("SideWallL", (0.8, 22.0, 11.0), (-11.6, 0.5, 5.2), mat_dark_hull, base_col, bevel=0.05, rot=(0, 0, math.radians(-8)))
    add_box("SideWallR", (0.8, 22.0, 11.0), (11.6, 0.5, 5.2), mat_dark_hull, base_col, bevel=0.05, rot=(0, 0, math.radians(8)))

    for px in [-9.2, -3.8, 3.8, 9.2]:
        add_box(f"ViewportPillar_{px}", (0.72, 0.85, 10.5), (px, 7.25, 5.2), mat_titanium, base_col, bevel=0.04)
    add_box("ViewportSill", (26.0, 0.9, 0.28), (0.0, 7.25, 3.85), mat_titanium, base_col, bevel=0.03)
    add_box("ViewportLintel", (26.0, 0.9, 0.28), (0.0, 7.25, 7.25), mat_titanium, base_col, bevel=0.03)

    # Lane 0 (lower '/' rising v=0.72->0.46, d=18.4) in Base; Lane 1 (upper '\' descending v=0.46->0.72, d=15.6) in Mid!
    build_sloped_conveyor(scene, cam_obj, "OrbitalMagLow", 0.72, 0.46, 18.4, mat_titanium, mat_belt, mat_plasma_cyan, mat_dark_hull, mat_plasma_cyan, base_col)
    build_sloped_conveyor(scene, cam_obj, "OrbitalMagBridgeOver", 0.46, 0.72, 15.6, mat_titanium, mat_belt, mat_plasma_cyan, mat_dark_hull, mat_amber, mid_col, with_under_shield=True)

    # Dual Octagonal Airlock Launch Hatches at u = 0.22 and u = 0.78 cleanly clear of tracks
    hatch_pts = [
        ("L", unproject_uv_at_cam_depth(scene, cam_obj, 0.22, 0.46, 19.6)),
        ("R", unproject_uv_at_cam_depth(scene, cam_obj, 0.78, 0.72, 16.5)),
    ]
    for tag, hp in hatch_pts:
        add_cyl(f"AirlockPedestal_{tag}", 0.90, max(0.5, hp.z), (hp.x, hp.y, hp.z * 0.5), (0, 0, 0), mat_dark_hull, base_col, segments=8, bevel=0.04)
        add_cyl(f"AirlockCollar_{tag}", 0.96, 0.18, (hp.x, hp.y, hp.z - 0.08), (0, 0, 0), mat_titanium, base_col, segments=8, bevel=0.03)
        add_torus(f"AirlockBeacon_{tag}", 0.74, 0.065, (hp.x, hp.y, hp.z + 0.04), (0, 0, 0), mat_amber if tag == "L" else mat_plasma_cyan, base_col, major_seg=32)
        add_cyl(f"AirlockPad_{tag}", 0.60, 0.08, (hp.x, hp.y, hp.z + 0.02), (0, 0, 0), mat_plasma_cyan, base_col, segments=16, bevel=0.01)

    for lx in [-5.8, 0.0, 5.8]:
        add_box(f"BayLampHousing_{lx}", (3.4, 0.65, 0.26), (lx, 2.8, 6.9), mat_dark_hull, base_col, bevel=0.03)
        add_box(f"BayLampTube_{lx}", (3.1, 0.34, 0.10), (lx, 2.8, 6.76), mat_star, base_col, bevel=0.01)

    add_box("FG_TopGantry", (26.0, 0.75, 0.65), (0.0, fg_top_y, fg_top_z + 0.16), mat_dark_hull, fg_col, bevel=0.05)
    add_box("FG_TopPlasmaTrim", (24.0, 0.20, 0.12), (0.0, fg_top_y - 0.35, fg_top_z - 0.14), mat_plasma_cyan, fg_col, bevel=0.02)
    add_box("FG_BottomChuteLip", (26.0, 0.85, 0.45), (0.0, fg_bot_y, fg_bot_z - 0.18), mat_dark_hull, fg_col, bevel=0.05)
    add_box("FG_BottomTiTrim", (25.0, 0.30, 0.14), (0.0, fg_bot_y + 0.30, fg_bot_z + 0.02), mat_titanium, fg_col, bevel=0.02)

    add_area_light(scene, "OrbitalKeyL", (-5.5, 1.5, 7.8), (-4.0, 2.2, 1.2), 950.0, 4.4, (0.86, 0.95, 1.0))
    add_area_light(scene, "OrbitalKeyR", (5.5, 1.5, 7.8), (4.0, 2.2, 1.2), 950.0, 4.4, (0.86, 0.95, 1.0))
    add_area_light(scene, "OrbitalFrontFill", (0.0, -10.5, 5.5), (0.0, 2.5, 2.2), 520.0, 5.5, (0.78, 0.90, 1.0))

    world = bpy.data.worlds.new("OrbitalWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    bg.inputs["Color"].default_value = (0.015, 0.024, 0.048, 1.0)
    bg.inputs["Strength"].default_value = 0.72

    configure_and_render_3layer(scene, base_col, mid_col, fg_col, "orbital_arena.blend", "arena_orbital_base.png", "arena_orbital_mid.png", "arena_orbital_fg.png")
    print("ORBITAL_ARENA_COMPLETE")


if __name__ == "__main__":
    only = [a for a in sys.argv if a in ("--neon", "--greenhouse", "--orbital")]
    if not only or "--neon" in only:
        build_neon_arena()
    if not only or "--greenhouse" in only:
        build_greenhouse_arena()
    if not only or "--orbital" in only:
        build_orbital_arena()
