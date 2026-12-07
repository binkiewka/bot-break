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


def add_cone(name, radius1, radius2, depth, location, rot, mat, collection, segments=6):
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

    # Assert linear projection match at u=0.15, 0.50, 0.85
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
        # Solid crossover bridge shroud under the center crossing span [0.42, 0.58]
        local_box("BridgeDeck", (3.65, 1.82, 0.62), (0.0, -0.04, -0.34), mat_dark, 0.05)
        local_box("BridgeRimTop", (3.72, 1.88, 0.14), (0.0, -0.06, -0.02), mat_rail, 0.02)
        local_box("BridgeTrimGlow", (3.45, 0.12, 0.14), (0.0, -0.96, -0.34), mat_beacon, 0.02)

    # Side edge piers safely clear of center crossings (u = 0.05, 0.95)
    for eu in (0.06, 0.94):
        ev = y_start + (y_end - y_start) * eu
        ep = unproject_uv_at_cam_depth(scene, cam_obj, eu, ev, d_cam)
        if ep.z > 0.35:
            add_box(f"{name_prefix}_Pier_{eu:.2f}", (0.42, 1.15, ep.z - 0.15), (ep.x, ep.y, (ep.z - 0.15) * 0.5), mat_dark, col, bevel=0.03)


def build_tunnel_hood(
    scene,
    cam_obj,
    name_prefix,
    u_min,
    u_max,
    y_belt,
    z_top,
    mat_shell,
    mat_trim,
    mat_glow,
    col,
):
    x_l, _ = solve_world_x_for_canvas_u(scene, cam_obj, u_min, y_belt, z_top)
    x_r, _ = solve_world_x_for_canvas_u(scene, cam_obj, u_max, y_belt, z_top)
    cx = 0.5 * (x_l + x_r)
    span_w = abs(x_r - x_l) + 0.12
    tunnel_h = 1.95
    center_z = z_top + 0.68

    # Industrial front shield fascia + roof + glowing arch portal frames
    add_box(f"{name_prefix}_Roof", (span_w, 1.92, 0.22), (cx, y_belt - 0.08, center_z + tunnel_h * 0.45), mat_trim, col, bevel=0.04)
    add_box(f"{name_prefix}_FrontFascia", (span_w, 0.22, tunnel_h), (cx, y_belt - 0.96, center_z), mat_shell, col, bevel=0.05)
    add_box(f"{name_prefix}_BackWall", (span_w, 0.20, tunnel_h), (cx, y_belt + 0.88, center_z), mat_shell, col, bevel=0.04)
    add_box(f"{name_prefix}_FasciaStripe", (span_w - 0.18, 0.08, 0.14), (cx, y_belt - 1.07, center_z + 0.36), mat_glow, col, bevel=0.015)
    add_box(f"{name_prefix}_LowerTrim", (span_w - 0.10, 0.10, 0.16), (cx, y_belt - 1.05, center_z - 0.52), mat_trim, col, bevel=0.02)
    for side, sx in [("L", x_l), ("R", x_r)]:
        add_box(f"{name_prefix}_ArchCol_{side}", (0.24, 1.98, tunnel_h + 0.06), (sx, y_belt - 0.06, center_z), mat_trim, col, bevel=0.03)
        add_box(f"{name_prefix}_ArchBeacon_{side}", (0.12, 0.26, tunnel_h * 0.72), (sx, y_belt - 0.98, center_z + 0.10), mat_glow, col, bevel=0.02)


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

    # Pass 1: Base only (opaque)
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

    # Pass 2: Mid layer (tunnels & crossing overpasses, Base held out)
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

    # Pass 3: Foreground holdout (Base & Mid held out)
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


def build_cryo_arena():
    clear_scene()
    scene = bpy.context.scene
    enable_optix_gpu(scene)

    base_col = bpy.data.collections.new("ArenaBase")
    mid_col = bpy.data.collections.new("ArenaMid")
    fg_col = bpy.data.collections.new("ArenaForeground")
    scene.collection.children.link(base_col)
    scene.collection.children.link(mid_col)
    scene.collection.children.link(fg_col)

    mat_wall = make_principled("CryoWall", (0.06, 0.14, 0.25, 1.0), metallic=0.25, roughness=0.28, coat_weight=0.35)
    mat_panel = make_principled("CryoPanel", (0.10, 0.22, 0.36, 1.0), metallic=0.45, roughness=0.20, coat_weight=0.45)
    mat_frost_floor = make_principled("FrostFloor", (0.04, 0.10, 0.19, 1.0), metallic=0.12, roughness=0.09, coat_weight=0.75, coat_roughness=0.03)
    mat_silver = make_principled("FrostSilver", (0.78, 0.88, 0.96, 1.0), metallic=0.92, roughness=0.16)
    mat_dark_steel = make_principled("CryoDark", (0.05, 0.10, 0.18, 1.0), metallic=0.75, roughness=0.26)
    mat_belt = make_principled("CryoBelt", (0.05, 0.08, 0.14, 1.0), metallic=0.10, roughness=0.45)
    mat_cyan_glow = make_principled("CryoCyanGlow", (0.05, 0.90, 1.0, 1.0), roughness=0.12, emission_color=(0.05, 0.90, 1.0, 1.0), emission_strength=3.4)
    mat_ice_crystal = make_principled("IceCrystal", (0.58, 0.92, 1.0, 1.0), metallic=0.0, roughness=0.06, transmission_weight=0.78, coat_weight=0.80, emission_color=(0.25, 0.78, 1.0, 1.0), emission_strength=0.35)
    mat_frost_trim = make_principled("CryoTrim", (0.12, 0.85, 0.98, 1.0), roughness=0.18, coat_weight=0.5, emission_color=(0.10, 0.82, 0.98, 1.0), emission_strength=0.45)
    mat_white_led = make_principled("CryoTaskLight", (0.85, 0.98, 1.0, 1.0), emission_color=(0.85, 0.98, 1.0, 1.0), emission_strength=6.2)

    cam_obj, fg_top_y, fg_top_z, fg_bot_y, fg_bot_z = setup_base_camera(scene)

    # 3 distinct stacked cryo conveyor tiers!
    t0_z, t1_z, t2_z = 2.85, 1.65, 0.52
    t0_y, v0 = solve_lane_y_for_canvas_v(scene, cam_obj, 0.34, t0_z, y_min=-10.0, y_max=7.2)
    t1_y, v1 = solve_lane_y_for_canvas_v(scene, cam_obj, 0.56, t1_z, y_min=-10.0, y_max=6.5)
    t2_y, v2 = solve_lane_y_for_canvas_v(scene, cam_obj, 0.77, t2_z, y_min=-12.0, y_max=6.0)
    print(f"CRYO_3TIERS: v0={v0:.4f}, v1={v1:.4f}, v2={v2:.4f}")
    assert abs(v0 - 0.34) < 0.005
    assert abs(v1 - 0.56) < 0.005
    assert abs(v2 - 0.77) < 0.005

    # Frosted floor & safety cyan markings
    add_box("CryoFloor", (32.0, 24.0, 0.4), (0.0, 2.0, -0.2), mat_frost_floor, base_col, bevel=0.0)
    add_box("CryoStripeRear", (26.0, 0.22, 0.02), (0.0, 5.2, 0.01), mat_frost_trim, base_col, bevel=0.0)
    add_box("CryoStripeMid", (26.0, 0.16, 0.02), (0.0, 1.4, 0.01), mat_frost_trim, base_col, bevel=0.0)

    # Insulated cryo walls & ribbed chill panels
    add_box("BackWall", (32.0, 0.6, 11.0), (0.0, 7.6, 5.2), mat_wall, base_col, bevel=0.05)
    add_box("SideWallL", (0.8, 22.0, 11.0), (-11.6, 0.5, 5.2), mat_panel, base_col, bevel=0.05, rot=(0, 0, math.radians(-8)))
    add_box("SideWallR", (0.8, 22.0, 11.0), (11.6, 0.5, 5.2), mat_panel, base_col, bevel=0.05, rot=(0, 0, math.radians(8)))

    for px in [-8.2, -3.2, 3.2, 8.2]:
        add_box(f"CryoPillar_{px}", (0.95, 0.90, 10.5), (px, 7.1, 5.0), mat_panel, base_col, bevel=0.04)
        add_cyl(f"CoolantTank_{px}", 0.28, 3.6, (px, 6.55, 4.45), (0, 0, 0), mat_cyan_glow, base_col, segments=24, bevel=0.02)
        add_cyl(f"CoolantCapTop_{px}", 0.36, 0.28, (px, 6.55, 6.25), (0, 0, 0), mat_silver, base_col, segments=24)
        add_cyl(f"CoolantCapBot_{px}", 0.36, 0.28, (px, 6.55, 2.65), (0, 0, 0), mat_silver, base_col, segments=24)

    # Center circular freezer vault bulkhead (framed high above Tier 0)
    add_cyl("VaultOuterRing", 1.95, 0.55, (0.0, 7.15, 4.75), (math.radians(90), 0, 0), mat_silver, base_col, segments=36, bevel=0.04)
    add_cyl("VaultDoorDisc", 1.65, 0.42, (0.0, 7.05, 4.75), (math.radians(90), 0, 0), mat_panel, base_col, segments=36, bevel=0.03)
    add_cyl("VaultInnerGlow", 1.25, 0.14, (0.0, 6.82, 4.75), (math.radians(90), 0, 0), mat_cyan_glow, base_col, segments=36, bevel=0.01)
    add_cyl("VaultCenterHub", 0.45, 0.32, (0.0, 6.72, 4.75), (math.radians(90), 0, 0), mat_silver, base_col, segments=24, bevel=0.02)
    add_box("VaultSpokeH", (1.8, 0.14, 0.16), (0.0, 6.74, 4.75), mat_silver, base_col, bevel=0.02)
    add_box("VaultSpokeV", (0.16, 0.14, 1.8), (0.0, 6.74, 4.75), mat_silver, base_col, bevel=0.02)

    # Frosted ice crystal clusters at the far sides
    for side, cx in [("L", -9.6), ("R", 9.6)]:
        add_cone(f"IceShardA_{side}", 0.55, 0.05, 1.9, (cx, 5.6, 0.95), (0.15, -0.18 if side == "L" else 0.18, 0.2), mat_ice_crystal, base_col, segments=6)
        add_cone(f"IceShardB_{side}", 0.42, 0.04, 1.4, (cx * 0.92, 4.9, 0.7), (-0.1, 0.22 if side == "L" else -0.22, -0.4), mat_ice_crystal, base_col, segments=6)

    # Three calibrated conveyor tiers in Base + Cryo Freezer Tunnels in Mid
    build_conveyor("CryoTier0", t0_y, t0_z, 22.0, mat_silver, mat_belt, mat_frost_trim, mat_dark_steel, mat_cyan_glow, base_col, hood_height=0.88)
    build_conveyor("CryoTier1", t1_y, t1_z, 23.2, mat_silver, mat_belt, mat_frost_trim, mat_dark_steel, mat_cyan_glow, base_col, hood_height=0.88)
    build_conveyor("CryoTier2", t2_y, t2_z, 24.5, mat_silver, mat_belt, mat_frost_trim, mat_dark_steel, mat_cyan_glow, base_col, hood_height=0.88)

    build_tunnel_hood(scene, cam_obj, "CryoTunnelTop", 0.38, 0.62, t0_y, t0_z, mat_panel, mat_silver, mat_cyan_glow, mid_col)
    build_tunnel_hood(scene, cam_obj, "CryoBaffleBotL", 0.18, 0.34, t2_y, t2_z, mat_panel, mat_silver, mat_cyan_glow, mid_col)
    build_tunnel_hood(scene, cam_obj, "CryoBaffleBotR", 0.66, 0.82, t2_y, t2_z, mat_panel, mat_silver, mat_cyan_glow, mid_col)

    for lx in [-5.8, 0.0, 5.8]:
        add_box(f"TaskLampHousing_{lx}", (3.4, 0.65, 0.26), (lx, 2.8, 6.9), mat_dark_steel, base_col, bevel=0.03)
        add_box(f"TaskLampTube_{lx}", (3.1, 0.36, 0.10), (lx, 2.8, 6.76), mat_white_led, base_col, bevel=0.01)

    add_box("FG_TopGantry", (26.0, 0.75, 0.65), (0.0, fg_top_y, fg_top_z + 0.16), mat_dark_steel, fg_col, bevel=0.05)
    add_box("FG_TopCyanTrim", (24.0, 0.20, 0.12), (0.0, fg_top_y - 0.35, fg_top_z - 0.14), mat_frost_trim, fg_col, bevel=0.02)
    add_box("FG_BottomChuteLip", (26.0, 0.85, 0.45), (0.0, fg_bot_y, fg_bot_z - 0.18), mat_dark_steel, fg_col, bevel=0.05)
    add_box("FG_BottomSilverTrim", (25.0, 0.30, 0.14), (0.0, fg_bot_y + 0.30, fg_bot_z + 0.02), mat_silver, fg_col, bevel=0.02)

    add_area_light(scene, "CryoKeyL", (-5.5, 1.5, 7.8), (-4.0, 2.2, 1.2), 960.0, 4.4, (0.80, 0.94, 1.0))
    add_area_light(scene, "CryoKeyR", (5.5, 1.5, 7.8), (4.0, 2.2, 1.2), 960.0, 4.4, (0.80, 0.94, 1.0))
    add_area_light(scene, "CryoFrontFill", (0.0, -10.5, 5.5), (0.0, 2.5, 2.2), 540.0, 5.5, (0.72, 0.90, 1.0))

    world = bpy.data.worlds.new("CryoWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    bg.inputs["Color"].default_value = (0.03, 0.08, 0.16, 1.0)
    bg.inputs["Strength"].default_value = 0.85

    configure_and_render_3layer(scene, base_col, mid_col, fg_col, "cryo_arena.blend", "arena_cryo_base.png", "arena_cryo_mid.png", "arena_cryo_fg.png")
    print("CRYO_ARENA_COMPLETE")


def build_foundry_arena():
    clear_scene()
    scene = bpy.context.scene
    enable_optix_gpu(scene)

    base_col = bpy.data.collections.new("ArenaBase")
    mid_col = bpy.data.collections.new("ArenaMid")
    fg_col = bpy.data.collections.new("ArenaForeground")
    scene.collection.children.link(base_col)
    scene.collection.children.link(mid_col)
    scene.collection.children.link(fg_col)

    mat_iron_wall = make_principled("FoundryWall", (0.055, 0.052, 0.068, 1.0), metallic=0.65, roughness=0.40)
    mat_dark_iron = make_principled("DarkIron", (0.035, 0.036, 0.045, 1.0), metallic=0.82, roughness=0.34)
    mat_floor = make_principled("FoundryFloor", (0.038, 0.034, 0.042, 1.0), metallic=0.35, roughness=0.22, coat_weight=0.35)
    mat_brass = make_principled("FoundryBrass", (0.84, 0.56, 0.22, 1.0), metallic=0.92, roughness=0.22)
    mat_belt = make_principled("FoundryBelt", (0.045, 0.042, 0.048, 1.0), metallic=0.18, roughness=0.52)
    mat_hazard = make_principled("FoundryHazard", (1.0, 0.56, 0.06, 1.0), roughness=0.22, coat_weight=0.45, emission_color=(1.0, 0.52, 0.04, 1.0), emission_strength=0.30)
    mat_molten = make_principled("MoltenCore", (1.0, 0.32, 0.03, 1.0), roughness=0.10, emission_color=(1.0, 0.34, 0.03, 1.0), emission_strength=4.2)
    mat_amber_beacon = make_principled("FoundryBeacon", (1.0, 0.70, 0.12, 1.0), emission_color=(1.0, 0.70, 0.12, 1.0), emission_strength=3.6)
    mat_warm_light = make_principled("FoundryTaskLight", (1.0, 0.90, 0.76, 1.0), emission_color=(1.0, 0.88, 0.70, 1.0), emission_strength=5.6)

    cam_obj, fg_top_y, fg_top_z, fg_bot_y, fg_bot_z = setup_base_camera(scene)

    add_box("FoundryFloor", (32.0, 24.0, 0.4), (0.0, 2.0, -0.2), mat_floor, base_col, bevel=0.0)
    add_box("FloorHazardRear", (26.0, 0.24, 0.02), (0.0, 5.2, 0.01), mat_hazard, base_col, bevel=0.0)
    add_box("FloorHazardMid", (26.0, 0.18, 0.02), (0.0, 1.4, 0.01), mat_hazard, base_col, bevel=0.0)

    add_box("BackWall", (32.0, 0.6, 11.0), (0.0, 7.6, 5.2), mat_iron_wall, base_col, bevel=0.05)
    add_box("SideWallL", (0.8, 22.0, 11.0), (-11.6, 0.5, 5.2), mat_dark_iron, base_col, bevel=0.05, rot=(0, 0, math.radians(-8)))
    add_box("SideWallR", (0.8, 22.0, 11.0), (11.6, 0.5, 5.2), mat_dark_iron, base_col, bevel=0.05, rot=(0, 0, math.radians(8)))

    # Brass steam pipes and pressure columns
    for px in [-8.4, -2.9, 2.9, 8.4]:
        add_box(f"IronPillar_{px}", (0.9, 0.95, 10.5), (px, 7.1, 5.0), mat_dark_iron, base_col, bevel=0.04)
        add_cyl(f"BrassPipe_{px}", 0.22, 9.6, (px + 0.52, 6.65, 4.8), (0, 0, 0), mat_brass, base_col, segments=20, bevel=0.01)

    # Dual recessed glowing furnace grates behind iron bars
    for fx in [-5.6, 5.6]:
        add_box(f"FurnaceFrame_{fx}", (3.4, 0.45, 3.1), (fx, 7.15, 3.6), mat_dark_iron, base_col, bevel=0.05)
        add_box(f"FurnaceGlow_{fx}", (2.7, 0.14, 2.4), (fx, 6.89, 3.6), mat_molten, base_col, bevel=0.02)
        for bx in [-0.95, -0.32, 0.32, 0.95]:
            add_box(f"FurnaceBar_{fx}_{bx}", (0.14, 0.16, 2.55), (fx + bx, 6.76, 3.6), mat_dark_iron, base_col, bevel=0.02)
        add_box(f"FurnaceBrassTrim_{fx}", (3.55, 0.24, 0.22), (fx, 6.82, 5.15), mat_brass, base_col, bevel=0.02)

    # Center Foundry pressure boiler gauge
    add_cyl("BoilerTank", 1.15, 3.6, (0.0, 6.85, 3.55), (0, 0, 0), mat_brass, base_col, segments=32, bevel=0.04)
    add_cyl("BoilerDial", 0.58, 0.18, (0.0, 5.65, 3.85), (math.radians(90), 0, 0), mat_amber_beacon, base_col, segments=24, bevel=0.01)
    add_box("BoilerNeedle", (0.10, 0.10, 0.42), (0.10, 5.54, 3.92), mat_dark_iron, base_col, bevel=0.01, rot=(0, math.radians(-32), 0))

    # Foundry Lower Flat Belt (v=0.58) in Base + Elevated Diagonal Brass Overpass (v=0.38->0.78) in Mid!
    d_base = 18.6
    d_mid = 15.6
    build_sloped_conveyor(
        scene, cam_obj, "FoundryFlatBase", 0.58, 0.58, d_base,
        mat_brass, mat_belt, mat_hazard, mat_dark_iron, mat_amber_beacon, base_col,
    )
    build_sloped_conveyor(
        scene, cam_obj, "FoundryBrassOverpass", 0.38, 0.78, d_mid,
        mat_brass, mat_belt, mat_hazard, mat_dark_iron, mat_amber_beacon, mid_col,
        with_under_shield=True,
    )

    # Dual glowing Molten Smelter Launch Shafts positioned cleanly clear of the diagonal overpass (u=0.32 & u=0.68)
    shaft_pts = [
        ("L", unproject_uv_at_cam_depth(scene, cam_obj, 0.32, 0.72, 16.5)),
        ("R", unproject_uv_at_cam_depth(scene, cam_obj, 0.68, 0.42, 19.2)),
    ]
    for tag, sp in shaft_pts:
        add_cyl(f"ShaftBase_{tag}", 0.84, max(0.6, sp.z), (sp.x, sp.y, sp.z * 0.5), (0, 0, 0), mat_dark_iron, base_col, segments=28, bevel=0.04)
        add_cyl(f"ShaftCollar_{tag}", 0.92, 0.22, (sp.x, sp.y, sp.z - 0.08), (0, 0, 0), mat_brass, base_col, segments=28, bevel=0.03)
        add_cyl(f"ShaftHazardBand_{tag}", 0.87, 0.14, (sp.x, sp.y, max(0.2, sp.z - 0.38)), (0, 0, 0), mat_hazard, base_col, segments=28, bevel=0.02)
        add_cyl(f"ShaftMoltenCore_{tag}", 0.62, 0.10, (sp.x, sp.y, sp.z + 0.04), (0, 0, 0), mat_molten, base_col, segments=24, bevel=0.01)

    for lx in [-5.8, 0.0, 5.8]:
        add_box(f"TaskLampHousing_{lx}", (3.4, 0.65, 0.26), (lx, 2.8, 6.9), mat_dark_iron, base_col, bevel=0.03)
        add_box(f"TaskLampTube_{lx}", (3.1, 0.36, 0.10), (lx, 2.8, 6.76), mat_warm_light, base_col, bevel=0.01)

    add_box("FG_TopGantry", (26.0, 0.75, 0.65), (0.0, fg_top_y, fg_top_z + 0.16), mat_dark_iron, fg_col, bevel=0.05)
    add_box("FG_TopHazardTrim", (24.0, 0.20, 0.12), (0.0, fg_top_y - 0.35, fg_top_z - 0.14), mat_hazard, fg_col, bevel=0.02)
    add_box("FG_BottomChuteLip", (26.0, 0.85, 0.45), (0.0, fg_bot_y, fg_bot_z - 0.18), mat_dark_iron, fg_col, bevel=0.05)
    add_box("FG_BottomBrassTrim", (25.0, 0.30, 0.14), (0.0, fg_bot_y + 0.30, fg_bot_z + 0.02), mat_brass, fg_col, bevel=0.02)

    add_area_light(scene, "FoundryKeyL", (-5.5, 1.5, 7.8), (-4.0, 2.2, 1.2), 980.0, 4.4, (1.0, 0.90, 0.78))
    add_area_light(scene, "FoundryKeyR", (5.5, 1.5, 7.8), (4.0, 2.2, 1.2), 980.0, 4.4, (1.0, 0.90, 0.78))
    add_area_light(scene, "FurnaceWarmFill", (0.0, 6.2, 3.6), (0.0, 2.2, 1.5), 760.0, 5.0, (1.0, 0.56, 0.24))
    add_area_light(scene, "FoundryFrontFill", (0.0, -10.5, 5.5), (0.0, 2.5, 2.2), 480.0, 5.5, (0.85, 0.88, 0.96))

    world = bpy.data.worlds.new("FoundryWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    bg.inputs["Color"].default_value = (0.06, 0.04, 0.03, 1.0)
    bg.inputs["Strength"].default_value = 0.70

    configure_and_render_3layer(scene, base_col, mid_col, fg_col, "foundry_arena.blend", "arena_foundry_base.png", "arena_foundry_mid.png", "arena_foundry_fg.png")
    print("FOUNDRY_ARENA_COMPLETE")


if __name__ == "__main__":
    only = [a for a in sys.argv if a in ("--cryo", "--foundry")]
    if not only or "--cryo" in only:
        build_cryo_arena()
    if not only or "--foundry" in only:
        build_foundry_arena()
