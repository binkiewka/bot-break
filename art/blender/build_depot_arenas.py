#!/usr/bin/env python3
"""Photorealistic Cycles OptiX renderer for all 6 Depot Conveyor arenas
(`depot`, `cryo`, `foundry`, `neon`, `greenhouse`, `orbital`).

Uses PolyHaven CC0 2K EXR HDRIs, scanned PBR textures, photogrammetry glTF props,
and weathered signage decals while preserving 100% exact camera-calibrated conveyor
belt tracks, sloped/crossing overpasses, tunnels, and launch ports from shared/constants.ts.
"""
import json
import math
import os
import random
import sys
import bpy
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Matrix, Vector

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)
import photoreal_kit as pk

ROOT_DIR = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
IMG_DIR = os.path.join(ROOT_DIR, "art", "images")
BLEND_DIR = os.path.join(SCRIPT_DIR, "blend")
TEX_DIR = os.path.join(SCRIPT_DIR, "textures")
PH_DIR = os.path.join(ROOT_DIR, "art", "polyhaven")
OUT_ASSETS = os.path.join(ROOT_DIR, "art", "masters", "arenas")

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
                    d.use = d.type == dev_type
                scene.cycles.device = "GPU"
                if dev_type == "OPTIX":
                    scene.cycles.denoiser = "OPTIX"
                print(f"CYCLES_DEVICE_ACTIVE: {dev_type} ({devs[0].name})")
                return
        except Exception as exc:
            print(f"GPU init skip {dev_type}: {exc}")
    scene.cycles.device = "CPU"


# =========================================================================
# PolyHaven 2K HDRI World & Scanned PBR Material Library
# =========================================================================
def setup_hdri_world(scene, hdri_id: str, strength: float = 0.30, rot_z_deg: float = 0.0, fallback=(0.02, 0.03, 0.05, 1.0), color_tint=None):
    world = bpy.data.worlds.new(f"World_{hdri_id}")
    scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputWorld")
    bg = nt.nodes.new("ShaderNodeBackground")
    bg.inputs["Strength"].default_value = strength

    exr_path = os.path.join(PH_DIR, "hdris", f"{hdri_id}.exr")
    if os.path.exists(exr_path):
        tc = nt.nodes.new("ShaderNodeTexCoord")
        mp = nt.nodes.new("ShaderNodeMapping")
        mp.inputs["Rotation"].default_value = (0.0, 0.0, math.radians(rot_z_deg))
        env = nt.nodes.new("ShaderNodeTexEnvironment")
        env.image = bpy.data.images.load(exr_path, check_existing=True)
        nt.links.new(tc.outputs["Generated"], mp.inputs["Vector"])
        nt.links.new(mp.outputs["Vector"], env.inputs["Vector"])
        if color_tint is not None:
            mix = nt.nodes.new("ShaderNodeMix")
            mix.data_type = "RGBA"
            mix.blend_type = "MULTIPLY"
            mix.inputs["Factor"].default_value = 1.0
            mix.inputs["B"].default_value = (color_tint[0], color_tint[1], color_tint[2], 1.0)
            nt.links.new(env.outputs["Color"], mix.inputs["A"])
            nt.links.new(mix.outputs["Result"], bg.inputs["Color"])
        else:
            nt.links.new(env.outputs["Color"], bg.inputs["Color"])
    else:
        bg.inputs["Color"].default_value = fallback

    nt.links.new(bg.outputs["Background"], out.inputs["Surface"])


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


def make_ph_pbr(
    name: str,
    tex_id: str,
    scale=(0.35, 0.35, 0.35),
    tint=(1.0, 1.0, 1.0, 1.0),
    tint_fac: float = 0.0,
    rough_mul: float = 1.0,
    bump_strength: float = 0.36,
    metallic: float = 0.0,
    coat: float = 0.0,
    coat_roughness: float = 0.06,
    rot_deg=(0.0, 0.0, 0.0),
):
    """Real PolyHaven scanned PBR material mapped seamlessly with Object BOX projection."""
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    tc = nt.nodes.new("ShaderNodeTexCoord")
    mp = nt.nodes.new("ShaderNodeMapping")
    mp.inputs["Scale"].default_value = scale
    mp.inputs["Rotation"].default_value = tuple(math.radians(a) for a in rot_deg)
    nt.links.new(tc.outputs["Object"], mp.inputs["Vector"])

    tdir = os.path.join(PH_DIR, "textures", tex_id)
    diff_path = os.path.join(tdir, "diff.jpg")
    rough_path = os.path.join(tdir, "rough.jpg")

    if os.path.exists(diff_path):
        diff_tex = nt.nodes.new("ShaderNodeTexImage")
        diff_tex.image = bpy.data.images.load(diff_path, check_existing=True)
        diff_tex.projection = "BOX"
        diff_tex.projection_blend = 0.28
        nt.links.new(mp.outputs["Vector"], diff_tex.inputs["Vector"])

        if tint_fac > 0.001:
            mix_c = nt.nodes.new("ShaderNodeMix")
            mix_c.data_type = "RGBA"
            mix_c.blend_type = "MULTIPLY"
            mix_c.inputs["Factor"].default_value = tint_fac
            mix_c.inputs["B"].default_value = tint
            nt.links.new(diff_tex.outputs["Color"], mix_c.inputs["A"])
            nt.links.new(mix_c.outputs["Result"], bsdf.inputs["Base Color"])
        else:
            nt.links.new(diff_tex.outputs["Color"], bsdf.inputs["Base Color"])

        if bump_strength > 0.001:
            rgb2bw = nt.nodes.new("ShaderNodeRGBToBW")
            bmp = nt.nodes.new("ShaderNodeBump")
            bmp.inputs["Strength"].default_value = bump_strength
            bmp.inputs["Distance"].default_value = 0.032
            nt.links.new(diff_tex.outputs["Color"], rgb2bw.inputs["Color"])
            nt.links.new(rgb2bw.outputs["Val"], bmp.inputs["Height"])
            nt.links.new(bmp.outputs["Normal"], bsdf.inputs["Normal"])

    if os.path.exists(rough_path):
        r_tex = nt.nodes.new("ShaderNodeTexImage")
        img_r = bpy.data.images.load(rough_path, check_existing=True)
        img_r.colorspace_settings.name = "Non-Color"
        r_tex.image = img_r
        r_tex.projection = "BOX"
        r_tex.projection_blend = 0.28
        nt.links.new(mp.outputs["Vector"], r_tex.inputs["Vector"])
        if abs(rough_mul - 1.0) > 0.01:
            mul = nt.nodes.new("ShaderNodeMath")
            mul.operation = "MULTIPLY"
            mul.use_clamp = True
            mul.inputs[1].default_value = rough_mul
            nt.links.new(r_tex.outputs["Color"], mul.inputs[0])
            nt.links.new(mul.outputs["Value"], bsdf.inputs["Roughness"])
        else:
            nt.links.new(r_tex.outputs["Color"], bsdf.inputs["Roughness"])
    else:
        bsdf.inputs["Roughness"].default_value = 0.42

    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Coat Weight"].default_value = coat
    bsdf.inputs["Coat Roughness"].default_value = coat_roughness
    pk.add_ao_grounding(mat, ao_distance=0.55, ao_darkness=0.38)
    return mat


def make_image_decal_mat(name: str, img_path: str, emission_strength: float = 0.14, roughness: float = 0.62):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    tc = nt.nodes.new("ShaderNodeTexCoord")
    tex = nt.nodes.new("ShaderNodeTexImage")
    if os.path.exists(img_path):
        tex.image = bpy.data.images.load(img_path, check_existing=True)
        tex.interpolation = "Cubic"
    nt.links.new(tc.outputs["UV"], tex.inputs["Vector"])
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = roughness
    if emission_strength > 0:
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Emission Color"])
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


# =========================================================================
# PolyHaven glTF Photogrammetry 3D Prop Importer (safe single-user instancing)
# =========================================================================
_MODEL_TEMPLATES = {}


def reset_model_cache():
    _MODEL_TEMPLATES.clear()


def _load_ph_template(model_id: str):
    if model_id in _MODEL_TEMPLATES:
        return _MODEL_TEMPLATES[model_id]
    mdir = os.path.join(PH_DIR, "models", model_id)
    meta_path = os.path.join(mdir, "meta.json")
    if not os.path.exists(meta_path):
        return None
    meta = json.load(open(meta_path, encoding="utf-8"))
    gltf_path = os.path.join(mdir, meta["gltf"])
    if not os.path.exists(gltf_path):
        return None

    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=gltf_path)
    added = [o for o in bpy.data.objects if o not in before]
    meshes = [o for o in added if o.type == "MESH"]
    if not meshes:
        return None

    bpy.context.view_layer.update()
    bpy.ops.object.select_all(action="DESELECT")
    for m in meshes:
        m.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    bpy.ops.object.make_single_user(type="SELECTED_OBJECTS", object=False, obdata=True)
    bpy.ops.object.parent_clear(type="CLEAR_KEEP_TRANSFORM")
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    if len(meshes) > 1:
        bpy.ops.object.join()
    joined = bpy.context.active_object
    joined.name = f"Template_{model_id}"
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    for o in list(bpy.data.objects):
        if o not in before and o != joined:
            bpy.data.objects.remove(o, do_unlink=True)

    xs = [v.co.x for v in joined.data.vertices]
    ys = [v.co.y for v in joined.data.vertices]
    zs = [v.co.z for v in joined.data.vertices]
    cx = 0.5 * (min(xs) + max(xs))
    cy = 0.5 * (min(ys) + max(ys))
    min_z = min(zs)
    h = max(1e-4, max(zs) - min_z)
    inv_h = 1.0 / h
    for v in joined.data.vertices:
        v.co.x = (v.co.x - cx) * inv_h
        v.co.y = (v.co.y - cy) * inv_h
        v.co.z = (v.co.z - min_z) * inv_h
    joined.data.update()
    for p in joined.data.polygons:
        p.use_smooth = True

    for col in list(joined.users_collection):
        col.objects.unlink(joined)
    _MODEL_TEMPLATES[model_id] = joined
    return joined


def place_ph_model(
    name: str,
    model_id: str,
    location,
    target_height: float,
    rot_deg=(0.0, 0.0, 0.0),
    collection=None,
    override_mat=None,
    scale_mult=(1.0, 1.0, 1.0),
):
    tmpl = _load_ph_template(model_id)
    if tmpl is None:
        return None
    inst = tmpl.copy()
    inst.name = name
    if override_mat is not None:
        inst.data = tmpl.data.copy()
        inst.data.materials.clear()
        inst.data.materials.append(override_mat)
    inst.location = location
    inst.rotation_euler = tuple(math.radians(a) for a in rot_deg)
    inst.scale = (
        target_height * scale_mult[0],
        target_height * scale_mult[1],
        target_height * scale_mult[2],
    )
    if collection is not None:
        collection.objects.link(inst)
    return inst


# =========================================================================
# Geometry, Lighting & Exact Camera Calibration Helpers
# =========================================================================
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


def add_decal_quad(name, width, height, location, rot_euler, mat, collection, u_rep=1.0, v_rep=1.0):
    mesh = bpy.data.meshes.new(name + "_Mesh")
    obj = bpy.data.objects.new(name, mesh)
    collection.objects.link(obj)
    hw = width * 0.5
    hh = height * 0.5
    verts = [(-hw, 0.0, -hh), (hw, 0.0, -hh), (hw, 0.0, hh), (-hw, 0.0, hh)]
    faces = [(0, 1, 2, 3)]
    mesh.from_pydata(verts, [], faces)
    uv_layer = mesh.uv_layers.new(name="UVMap")
    uvs = [(0.0, 0.0), (u_rep, 0.0), (u_rep, v_rep), (0.0, v_rep)]
    for loop_idx, uv in enumerate(uvs):
        uv_layer.data[loop_idx].uv = uv
    mesh.update()
    obj.data.materials.append(mat)
    obj.location = location
    obj.rotation_euler = rot_euler
    return obj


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


def add_point_light(scene, name, loc, energy, color=(1.0, 0.78, 0.42), radius=0.16):
    ld = bpy.data.lights.new(name=name, type="POINT")
    ld.energy = energy
    ld.color = color
    ld.shadow_soft_size = radius
    lo = bpy.data.objects.new(name, ld)
    scene.collection.objects.link(lo)
    lo.location = loc
    return lo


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


def cam_pitch_euler(cam_obj):
    forward_vec = (cam_obj.matrix_world.to_3x3() @ Vector((0.0, 0.0, -1.0))).normalized()
    pitch = math.atan2(forward_vec.z, math.hypot(forward_vec.x, forward_vec.y))
    return (pitch, 0.0, 0.0)


def build_uv_banner(scene, cam_obj, name, u_min, u_max, v_top, v_bot, d_cam, mat_frame, mat_sign, col):
    p_tl = unproject_uv_at_cam_depth(scene, cam_obj, u_min, v_top, d_cam)
    p_br = unproject_uv_at_cam_depth(scene, cam_obj, u_max, v_bot, d_cam)
    p_tr = unproject_uv_at_cam_depth(scene, cam_obj, u_max, v_top, d_cam)
    p_bl = unproject_uv_at_cam_depth(scene, cam_obj, u_min, v_bot, d_cam)
    center = 0.25 * (p_tl + p_br + p_tr + p_bl)
    w = (p_tr - p_tl).length
    h = (p_tl - p_bl).length
    rot = cam_pitch_euler(cam_obj)
    add_box(f"{name}_Frame", (w + 0.16, 0.18, h + 0.14), center + Vector((0, 0.10, 0)), mat_frame, col, bevel=0.025, rot=rot)
    add_decal_quad(f"{name}_Face", w, h, center, rot, mat_sign, col)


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
    add_box(f"{name_prefix}_Beam", (length_x, 1.58, 0.34), (0.0, y_center, z_top - 0.21), mat_dark, col, bevel=0.035)
    add_box(f"{name_prefix}_FrontRail", (length_x, 0.15, 0.24), (0.0, y_center - 0.82, z_top - 0.02), mat_rail, col, bevel=0.03)
    add_box(f"{name_prefix}_BackRail", (length_x, 0.15, 0.24), (0.0, y_center + 0.82, z_top - 0.02), mat_rail, col, bevel=0.03)
    add_box(f"{name_prefix}_Belt", (length_x - 0.2, 1.42, 0.09), (0.0, y_center, z_top - 0.045), mat_belt, col, bevel=0.01)

    rib_count = 20
    for i in range(rib_count):
        rx = -length_x * 0.45 + (i / (rib_count - 1)) * (length_x * 0.90)
        add_box(f"{name_prefix}_Rib_{i}", (0.075, 1.38, 0.026), (rx, y_center, z_top + 0.004), mat_dark, col, bevel=0.005)
        if i % 2 == 0:
            add_box(f"{name_prefix}_TrimTab_{i}", (0.30, 0.06, 0.09), (rx, y_center - 0.88, z_top - 0.01), mat_trim, col, bevel=0.01)
            add_cyl(f"{name_prefix}_RollerPin_{i}", 0.045, 0.10, (rx + 0.34, y_center - 0.87, z_top - 0.02), (math.radians(90), 0, 0), mat_rail, col, segments=12, bevel=0.008)

    for side, sx in [("L", -length_x * 0.43), ("R", length_x * 0.43)]:
        add_box(f"{name_prefix}_ChuteHood_{side}", (1.32, 1.90, hood_height), (sx, y_center, z_top + hood_height * 0.52), mat_dark, col, bevel=0.05)
        add_box(f"{name_prefix}_ChuteTrim_{side}", (1.38, 1.96, 0.14), (sx, y_center, z_top + hood_height * 0.98), mat_trim, col, bevel=0.02)
        add_cyl(f"{name_prefix}_ChuteBeacon_{side}", 0.12, 0.18, (sx, y_center - 0.62, z_top + hood_height + 0.12), (0, 0, 0), mat_beacon, col, segments=16, bevel=0.02)

    for sx in [-7.8, -2.6, 2.6, 7.8]:
        leg_h = z_top - 0.28
        if leg_h > 0.1:
            add_box(f"{name_prefix}_Leg_{sx}", (0.38, 1.12, leg_h), (sx, y_center, leg_h * 0.5), mat_dark, col, bevel=0.025)
            add_box(f"{name_prefix}_LegFoot_{sx}", (0.56, 1.32, 0.10), (sx, y_center, 0.05), mat_rail, col, bevel=0.015)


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

    local_box("Beam", (length_x, 1.58, 0.34), (0.0, 0.0, -0.21), mat_dark, 0.035)
    local_box("FrontRail", (length_x, 0.15, 0.24), (0.0, -0.81, -0.02), mat_rail, 0.03)
    local_box("BackRail", (length_x, 0.15, 0.24), (0.0, 0.81, -0.02), mat_rail, 0.03)
    local_box("Belt", (length_x - 0.1, 1.42, 0.09), (0.0, 0.0, -0.045), mat_belt, 0.01)

    rib_count = 20
    for i in range(rib_count):
        rx = -length_x * 0.45 + (i / (rib_count - 1)) * (length_x * 0.90)
        local_box(f"Rib_{i}", (0.075, 1.38, 0.026), (rx, 0.0, 0.004), mat_dark, 0.005)
        if i % 2 == 0:
            local_box(f"TrimTab_{i}", (0.30, 0.06, 0.10), (rx, -0.86, -0.01), mat_trim, 0.01)
            local_box(f"Bolt_{i}", (0.06, 0.05, 0.06), (rx + 0.32, -0.87, -0.01), mat_rail, 0.008)

    if with_under_shield:
        local_box("BridgeDeck", (3.70, 1.84, 0.64), (0.0, -0.04, -0.35), mat_dark, 0.05)
        local_box("BridgeRimTop", (3.76, 1.90, 0.14), (0.0, -0.06, -0.02), mat_rail, 0.02)
        local_box("BridgeTrimGlow", (3.45, 0.12, 0.14), (0.0, -0.97, -0.35), mat_beacon, 0.02)

    for eu in (0.06, 0.94):
        ev = y_start + (y_end - y_start) * eu
        ep = unproject_uv_at_cam_depth(scene, cam_obj, eu, ev, d_cam)
        if ep.z > 0.35:
            add_box(f"{name_prefix}_Pier_{eu:.2f}", (0.44, 1.18, ep.z - 0.15), (ep.x, ep.y, (ep.z - 0.15) * 0.5), mat_dark, col, bevel=0.03)


def build_tunnel_hood(scene, cam_obj, name_prefix, u_min, u_max, y_belt, z_top, mat_shell, mat_trim, mat_glow, col, mat_roof=None):
    x_l, _ = solve_world_x_for_canvas_u(scene, cam_obj, u_min, y_belt, z_top)
    x_r, _ = solve_world_x_for_canvas_u(scene, cam_obj, u_max, y_belt, z_top)
    cx = 0.5 * (x_l + x_r)
    span_w = abs(x_r - x_l) + 0.12
    tunnel_h = 1.95
    center_z = z_top + 0.68

    add_box(f"{name_prefix}_Roof", (span_w, 1.94, 0.24), (cx, y_belt - 0.08, center_z + tunnel_h * 0.45), mat_roof or mat_trim, col, bevel=0.04)
    add_box(f"{name_prefix}_FrontFascia", (span_w, 0.24, tunnel_h), (cx, y_belt - 0.96, center_z), mat_shell, col, bevel=0.05)
    add_box(f"{name_prefix}_BackWall", (span_w, 0.20, tunnel_h), (cx, y_belt + 0.88, center_z), mat_shell, col, bevel=0.04)
    add_box(f"{name_prefix}_FasciaStripe", (span_w - 0.18, 0.08, 0.14), (cx, y_belt - 1.09, center_z + 0.36), mat_glow, col, bevel=0.015)
    add_box(f"{name_prefix}_LowerTrim", (span_w - 0.10, 0.10, 0.16), (cx, y_belt - 1.07, center_z - 0.52), mat_trim, col, bevel=0.02)
    for side, sx in [("L", x_l), ("R", x_r)]:
        add_box(f"{name_prefix}_ArchCol_{side}", (0.26, 2.00, tunnel_h + 0.06), (sx, y_belt - 0.06, center_z), mat_trim, col, bevel=0.03)
        add_box(f"{name_prefix}_ArchBeacon_{side}", (0.12, 0.26, tunnel_h * 0.72), (sx, y_belt - 0.99, center_z + 0.10), mat_glow, col, bevel=0.02)
    return cx, y_belt, center_z + tunnel_h * 0.57, span_w


def build_tunnel_hood_at_depth(scene, cam_obj, name_prefix, u_min, u_max, y_belt, d_cam, mat_shell, mat_trim, mat_glow, col, mat_roof=None):
    p_l = unproject_uv_at_cam_depth(scene, cam_obj, u_min, y_belt, d_cam)
    p_r = unproject_uv_at_cam_depth(scene, cam_obj, u_max, y_belt, d_cam)
    cx = 0.5 * (p_l.x + p_r.x)
    cy = p_l.y
    cz = p_l.z
    span_w = abs(p_r.x - p_l.x) + 0.12
    tunnel_h = 1.95
    center_z = cz + 0.68

    add_box(f"{name_prefix}_Roof", (span_w, 1.94, 0.24), (cx, cy - 0.08, center_z + tunnel_h * 0.45), mat_roof or mat_trim, col, bevel=0.04)
    add_box(f"{name_prefix}_FrontFascia", (span_w, 0.24, tunnel_h), (cx, cy - 0.96, center_z), mat_shell, col, bevel=0.05)
    add_box(f"{name_prefix}_BackWall", (span_w, 0.20, tunnel_h), (cx, cy + 0.88, center_z), mat_shell, col, bevel=0.04)
    add_box(f"{name_prefix}_FasciaStripe", (span_w - 0.18, 0.08, 0.14), (cx, cy - 1.09, center_z + 0.36), mat_glow, col, bevel=0.015)
    add_box(f"{name_prefix}_LowerTrim", (span_w - 0.10, 0.10, 0.16), (cx, cy - 1.07, center_z - 0.52), mat_trim, col, bevel=0.02)
    for side, sx in [("L", p_l.x), ("R", p_r.x)]:
        add_box(f"{name_prefix}_ArchCol_{side}", (0.26, 2.00, tunnel_h + 0.06), (sx, cy - 0.06, center_z), mat_trim, col, bevel=0.03)
        add_box(f"{name_prefix}_ArchBeacon_{side}", (0.12, 0.26, tunnel_h * 0.72), (sx, cy - 0.99, center_z + 0.10), mat_glow, col, bevel=0.02)
    return cx, cy, center_z + tunnel_h * 0.57, span_w


def configure_and_render(
    scene,
    base_col,
    mid_col,
    fg_col,
    blend_name,
    out_base,
    out_mid,
    out_fg,
    glare_threshold: float = 1.30,
    glare_strength: float = 0.28,
    glare_size: float = 0.66,
    dof_fstop: float = 7.1,
    samples: int = 128,
):
    pk.apply_cycles_quality(scene, samples=samples)
    if scene.camera:
        pk.apply_cinema_dof(scene.camera, focus_distance=17.8, fstop=dof_fstop)
    pk.setup_fog_glow_compositor(scene, threshold=glare_threshold, strength=glare_strength, size=glare_size)

    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(BLEND_DIR, blend_name))

    base_layer = bpy.context.view_layer.layer_collection.children.get("ArenaBase")
    mid_layer = bpy.context.view_layer.layer_collection.children.get("ArenaMid")
    fg_layer = bpy.context.view_layer.layer_collection.children.get("ArenaForeground")
    vol_col = bpy.data.collections.get("ArenaVolumetrics")

    for l in (base_layer, mid_layer, fg_layer):
        if l:
            l.holdout = False

    # Pass 1: Base opaque with optical Fog Glow bloom & atmospheric volumetrics
    base_col.hide_render = False
    if vol_col:
        vol_col.hide_render = False
    if mid_col:
        mid_col.hide_render = True
    fg_col.hide_render = True
    scene.render.film_transparent = False
    scene.render.use_compositing = True
    scene.render.filepath = os.path.join(OUT_ASSETS, out_base)
    bpy.ops.render.render(write_still=True)

    # Pass 2 & 3: Transparent holdout passes (compositing & volumetrics disabled for clean alpha)
    scene.render.use_compositing = False
    if vol_col:
        vol_col.hide_render = True

    if mid_col and out_mid:
        base_col.hide_render = False
        if base_layer:
            base_layer.holdout = True
        mid_col.hide_render = False
        fg_col.hide_render = True
        scene.render.film_transparent = True
        scene.render.filepath = os.path.join(OUT_ASSETS, out_mid)
        bpy.ops.render.render(write_still=True)

    base_col.hide_render = False
    if mid_col:
        mid_col.hide_render = False
    if base_layer:
        base_layer.holdout = True
    if mid_layer:
        mid_layer.holdout = True
    fg_col.hide_render = False
    scene.render.film_transparent = True
    scene.render.filepath = os.path.join(OUT_ASSETS, out_fg)
    bpy.ops.render.render(write_still=True)


def make_cols(scene, with_mid=True):
    base_col = bpy.data.collections.new("ArenaBase")
    scene.collection.children.link(base_col)
    mid_col = None
    if with_mid:
        mid_col = bpy.data.collections.new("ArenaMid")
        scene.collection.children.link(mid_col)
    fg_col = bpy.data.collections.new("ArenaForeground")
    scene.collection.children.link(fg_col)
    vol_col = bpy.data.collections.new("ArenaVolumetrics")
    scene.collection.children.link(vol_col)
    return base_col, mid_col, fg_col


# =========================================================================
# 1. DISPATCH BAY 01 (`depot`) — Photorealistic Industrial Warehouse (AmbientCG Concrete/Rubber/Steel + Skylight Gobo)
# =========================================================================
def build_depot():
    clear_scene()
    reset_model_cache()
    scene = bpy.context.scene
    enable_optix_gpu(scene)
    base_col, _, fg_col = make_cols(scene, with_mid=False)
    vol_col = bpy.data.collections.get("ArenaVolumetrics")
    cam_obj, fg_top_y, fg_top_z, fg_bot_y, fg_bot_z = setup_base_camera(scene)
    setup_hdri_world(scene, "aircraft_workshop_01", strength=0.30, rot_z_deg=20.0, color_tint=(0.54, 0.70, 0.96))

    mat_wall = make_ph_pbr("DepotWall", "corrugated_iron_02", scale=(0.40, 0.40, 0.40), tint=(0.14, 0.24, 0.42, 1.0), tint_fac=0.82, metallic=0.70, rough_mul=0.80, bump_strength=0.42)
    mat_frame = pk.make_ambientcg_pbr("DepotFrame", "MetalPlates006", scale=(0.42, 0.42, 0.42), tint=(0.13, 0.19, 0.31, 1.0), tint_fac=0.78, metallic=0.82, rough_mul=0.62, coat=0.18, bump_strength=0.38)
    mat_floor = pk.make_ambientcg_pbr("DepotEpoxyFloor", "Concrete034", scale=(0.28, 0.28, 0.28), tint=(0.18, 0.22, 0.30, 1.0), tint_fac=0.76, rough_mul=0.66, coat=0.42, coat_roughness=0.14, bump_strength=0.32)
    mat_steel = pk.make_ambientcg_pbr("DepotSteel", "Metal049A", scale=(0.55, 0.55, 0.55), tint=(0.78, 0.82, 0.88, 1.0), tint_fac=0.22, metallic=0.94, rough_mul=0.44, bump_strength=0.22)
    mat_dark_steel = pk.make_ambientcg_pbr("DepotDarkSteel", "DiamondPlate008C", scale=(0.68, 0.68, 0.68), tint=(0.16, 0.20, 0.28, 1.0), tint_fac=0.84, metallic=0.88, rough_mul=0.62, bump_strength=0.42)
    mat_belt = pk.make_conveyor_rubber_mat("DepotBeltRubber", tint=(0.06, 0.08, 0.11, 1.0))
    mat_orange = pk.make_ambientcg_pbr("DepotSafetyOrange", "Metal046B", scale=(0.6, 0.6, 0.6), tint=(0.95, 0.28, 0.05, 1.0), tint_fac=0.90, metallic=0.28, rough_mul=0.48, coat=0.32, bump_strength=0.18)
    mat_amber = make_principled("DepotAmber", (1.0, 0.65, 0.08, 1.0), roughness=0.15, emission_color=(1.0, 0.65, 0.08, 1.0), emission_strength=4.2)
    mat_cyan = make_principled("DepotCyan", (0.12, 0.90, 1.0, 1.0), roughness=0.12, emission_color=(0.12, 0.90, 1.0, 1.0), emission_strength=4.2)
    mat_task = make_principled("DepotTaskLight", (0.92, 0.97, 1.0, 1.0), emission_color=(0.90, 0.96, 1.0, 1.0), emission_strength=5.2)
    mat_showroom = make_principled("ShowroomWarmWall", (0.94, 0.88, 0.76, 1.0), emission_color=(1.0, 0.86, 0.62, 1.0), emission_strength=1.65)
    mat_glass = make_principled("SecurityGlass", (0.88, 0.96, 1.0, 1.0), roughness=0.02, transmission_weight=0.95, coat_weight=0.45)

    mat_poster_inc = make_image_decal_mat("PosterIncident", os.path.join(IMG_DIR, "poster_incident.png"), emission_strength=0.06, roughness=0.58)
    mat_poster_cln = make_image_decal_mat("PosterCleaner", os.path.join(IMG_DIR, "poster_cleaner.png"), emission_strength=0.06, roughness=0.58)
    mat_bay_sign = make_image_decal_mat("DepotBaySign", os.path.join(TEX_DIR, "depot_bay_sign.png"), emission_strength=0.18, roughness=0.55)
    mat_haz = make_image_decal_mat("DepotHazMat", os.path.join(TEX_DIR, "tactical_hazard.png"), emission_strength=0.04, roughness=0.55)

    lane0_z, lane1_z = 2.05, 0.85
    lane0_y, v0 = solve_lane_y_for_canvas_v(scene, cam_obj, 0.46, lane0_z, y_min=-10.0, y_max=7.0)
    lane1_y, v1 = solve_lane_y_for_canvas_v(scene, cam_obj, 0.70, lane1_z, y_min=-12.0, y_max=6.0)
    assert abs(v0 - 0.46) < 0.005 and abs(v1 - 0.70) < 0.005

    add_box("DepotFloor", (32.0, 24.0, 0.4), (0.0, 2.0, -0.2), mat_floor, base_col, bevel=0.0)
    add_decal_quad("FloorHazRear", 24.0, 0.34, (0.0, 5.2, 0.015), (math.radians(-90), 0, 0), mat_haz, base_col, u_rep=14.0, v_rep=1.0)
    add_decal_quad("FloorHazMid", 24.0, 0.24, (0.0, 1.4, 0.015), (math.radians(-90), 0, 0), mat_haz, base_col, u_rep=14.0, v_rep=1.0)

    add_box("BackWallMain", (32.0, 0.6, 11.0), (0.0, 7.6, 5.2), mat_wall, base_col, bevel=0.04)
    add_box("BackWallDado", (32.0, 0.68, 2.2), (0.0, 7.56, 1.1), mat_frame, base_col, bevel=0.03)
    add_decal_quad("BackWallHazard", 28.0, 0.24, (0.0, 7.20, 2.25), (0, 0, 0), mat_haz, base_col, u_rep=16.0, v_rep=1.0)
    add_box("SideWallL", (0.8, 22.0, 11.0), (-11.6, 0.5, 5.2), mat_frame, base_col, bevel=0.05, rot=(0, 0, math.radians(-8)))
    add_box("SideWallR", (0.8, 22.0, 11.0), (11.6, 0.5, 5.2), mat_frame, base_col, bevel=0.05, rot=(0, 0, math.radians(8)))

    for cx in [-8.6, -2.6, 3.2, 8.8]:
        add_box(f"Pillar_{cx}", (0.78, 0.96, 10.5), (cx, 7.1, 5.0), mat_frame, base_col, bevel=0.04)
        add_box(f"PillarSteelFlange_{cx}", (0.84, 1.02, 0.22), (cx, 7.1, 2.25), mat_steel, base_col, bevel=0.02)

    # Overhead Bay 01 Dispatch Gantry Sign (cleanly above Cleaner #04 poster)
    build_uv_banner(scene, cam_obj, "DepotSign", 0.31, 0.69, 0.062, 0.138, 21.8, mat_dark_steel, mat_bay_sign, base_col)

    # Showroom glass security door bay with cheerful waving bot inside
    add_box("ShowroomInteriorWall", (4.2, 0.4, 4.4), (6.0, 9.4, 2.8), mat_showroom, base_col, bevel=0.0)
    add_box("ShowroomStripe", (4.0, 0.1, 0.25), (6.0, 9.0, 3.1), mat_orange, base_col, bevel=0.0)
    add_box("ShowroomPedestal", (1.3, 0.9, 0.75), (6.5, 8.4, 1.25), mat_frame, base_col, bevel=0.03)
    add_box("ShowroomBotBody", (0.68, 0.58, 0.72), (6.5, 8.4, 2.15), mat_orange, base_col, bevel=0.10, rot=(0, 0, math.radians(-18)))
    add_box("ShowroomBotVisor", (0.50, 0.12, 0.26), (6.45, 8.08, 2.24), mat_dark_steel, base_col, bevel=0.03, rot=(0, 0, math.radians(-18)))
    add_box("ShowroomBotEyeL", (0.10, 0.06, 0.12), (6.34, 8.02, 2.25), mat_cyan, base_col, bevel=0.01)
    add_box("ShowroomBotEyeR", (0.10, 0.06, 0.12), (6.54, 8.08, 2.25), mat_cyan, base_col, bevel=0.01)
    add_box("ShowroomBotWaveArm", (0.14, 0.14, 0.48), (5.98, 8.32, 2.48), mat_steel, base_col, bevel=0.02, rot=(0, math.radians(32), 0))

    add_box("SecurityDoorPostL", (0.28, 0.48, 3.8), (4.2, 7.25, 2.15), mat_steel, base_col, bevel=0.025)
    add_box("SecurityDoorPostR", (0.28, 0.48, 3.8), (7.8, 7.25, 2.15), mat_steel, base_col, bevel=0.025)
    add_box("SecurityDoorTopBar", (3.88, 0.48, 0.28), (6.0, 7.25, 3.92), mat_steel, base_col, bevel=0.025)
    add_box("SecurityDoorGlass", (3.32, 0.06, 3.55), (6.0, 7.30, 2.10), mat_glass, base_col, bevel=0.01)
    add_box("SecurityDoorMullion", (0.12, 0.16, 3.55), (6.0, 7.26, 2.10), mat_steel, base_col, bevel=0.01)
    add_box("SecurityDoorPushBar", (1.4, 0.14, 0.11), (5.1, 7.18, 1.95), mat_orange, base_col, bevel=0.02)
    add_box("SecurityHeaderSign", (3.8, 0.25, 0.46), (6.0, 7.08, 4.35), mat_dark_steel, base_col, bevel=0.02)
    add_box("SecurityHeaderLED", (3.2, 0.08, 0.14), (6.0, 6.94, 4.35), mat_cyan, base_col, bevel=0.01)

    # Framed comedic posters
    add_box("PosterFrame_Incident", (2.15, 0.16, 2.75), (-5.5, 7.18, 3.45), mat_dark_steel, base_col, bevel=0.03)
    add_decal_quad("Poster_Incident", 1.88, 2.50, (-5.5, 7.06, 3.45), (0, 0, 0), mat_poster_inc, base_col)
    add_box("PosterFrame_Cleaner", (1.92, 0.16, 2.15), (0.3, 7.18, 2.86), mat_dark_steel, base_col, bevel=0.03)
    add_decal_quad("Poster_Cleaner", 1.68, 1.92, (0.3, 7.06, 2.86), (0, 0, 0), mat_poster_cln, base_col)

    # Photogrammetry warehouse props tucked cleanly against walls & corners!
    place_ph_model("PowerBoxL", "power_box_01", (-8.5, 6.55, 2.55), 1.45, (0, 0, 0), base_col)
    place_ph_model("UtilityBoxC", "utility_box_01", (-2.6, 6.55, 2.80), 1.25, (0, 0, 0), base_col)
    place_ph_model("FireExtR", "korean_fire_extinguisher_01", (3.2, 6.42, 2.25), 0.92, (0, 0, -15), base_col)
    place_ph_model("ToolChestL", "metal_tool_chest", (-7.6, 5.65, 0.0), 1.35, (0, 0, 14), base_col)
    place_ph_model("CardboardStackL", "cardboard_box_01", (-5.6, 5.85, 0.0), 1.05, (0, 0, -12), base_col)
    place_ph_model("PlasticCrateL", "plastic_crate_01", (-4.3, 5.90, 0.0), 0.72, (0, 0, 18), base_col)
    place_ph_model("WetFloorSignC", "WetFloorSign_01", (-1.1, 5.45, 0.0), 0.95, (0, 0, -22), base_col)
    place_ph_model("CardboardR", "cardboard_box_01", (8.1, 5.75, 0.0), 1.00, (0, 0, 20), base_col)
    place_ph_model("PlasticCrateR", "plastic_crate_02", (6.7, 5.75, 0.0), 0.78, (0, 0, -16), base_col)

    build_conveyor("ConveyorTop", lane0_y, lane0_z, 23.0, mat_steel, mat_belt, mat_orange, mat_dark_steel, mat_amber, base_col)
    build_conveyor("ConveyorBottom", lane1_y, lane1_z, 24.5, mat_steel, mat_belt, mat_orange, mat_dark_steel, mat_amber, base_col)

    for lx in [-5.8, 0.0, 5.8]:
        add_box(f"TaskLampHousing_{lx}", (3.4, 0.65, 0.26), (lx, 2.8, 6.8), mat_dark_steel, base_col, bevel=0.03)
        add_box(f"TaskLampTube_{lx}", (3.1, 0.36, 0.10), (lx, 2.8, 6.66), mat_task, base_col, bevel=0.01)

    add_box("FG_TopGantry", (26.0, 0.75, 0.65), (0.0, fg_top_y, fg_top_z + 0.16), mat_frame, fg_col, bevel=0.05)
    add_box("FG_TopOrangeTrim", (24.0, 0.20, 0.12), (0.0, fg_top_y - 0.35, fg_top_z - 0.14), mat_orange, fg_col, bevel=0.02)
    add_box("FG_BottomChuteLip", (26.0, 0.85, 0.45), (0.0, fg_bot_y, fg_bot_z - 0.18), mat_frame, fg_col, bevel=0.05)
    add_box("FG_BottomSteelTrim", (25.0, 0.30, 0.14), (0.0, fg_bot_y + 0.30, fg_bot_z + 0.02), mat_steel, fg_col, bevel=0.02)

    # Subtle industrial dust haze + Light Painter gridded softboxes & overhead skylight grating gobo
    pk.add_volumetric_haze_box(scene, "DepotAirHaze", (0.0, 5.2, 4.0), (26.0, 8.0, 7.5), density=0.0032, color=(0.82, 0.90, 1.0, 1.0), collection=vol_col)
    pk.add_shaped_area_light(scene, "OverheadKeyL", (-5.5, 1.5, 8.2), (-4.0, 2.2, 1.2), 780.0, 3.8, temperature=5400.0, spread_deg=62.0)
    pk.add_shaped_area_light(scene, "OverheadKeyR", (5.5, 1.5, 8.2), (4.0, 2.2, 1.2), 780.0, 3.8, temperature=5600.0, spread_deg=62.0)
    pk.add_shaped_area_light(scene, "ShowroomWarmFill", (6.0, 8.6, 3.8), (6.0, 8.2, 1.6), 500.0, 2.2, temperature=2900.0, spread_deg=75.0)
    pk.add_shaped_area_light(scene, "FrontFill", (0.0, -10.5, 5.5), (0.0, 2.5, 2.2), 240.0, 5.2, temperature=7200.0, spread_deg=82.0)
    pk.add_gobo_spot(scene, "DepotSkylightGobo", (0.0, 1.8, 9.6), (0.0, 3.8, 1.2), 540.0, spot_deg=68.0, temperature=5800.0, gobo_type="WAVE", gobo_scale=5.8, gobo_min=0.26)
    add_point_light(scene, "ChuteGlowL", (-8.5, lane1_y - 0.5, lane1_z + 1.9), 120.0, (1.0, 0.62, 0.16))
    add_point_light(scene, "ChuteGlowR", (8.5, lane1_y - 0.5, lane1_z + 1.9), 120.0, (1.0, 0.62, 0.16))

    configure_and_render(scene, base_col, None, fg_col, "depot_arena.blend", "arena_base.png", None, "arena_fg.png", glare_threshold=1.32, glare_strength=0.26)
    print("DEPOT_ARENA_COMPLETE")


# =========================================================================
# 2. COLD STORAGE BAY (`cryo`) — AmbientCG Ice003 & MetalPlates006, Cryo Mist & Caustic Refraction Gobo
# =========================================================================
def build_cryo():
    clear_scene()
    reset_model_cache()
    scene = bpy.context.scene
    enable_optix_gpu(scene)
    base_col, mid_col, fg_col = make_cols(scene, with_mid=True)
    vol_col = bpy.data.collections.get("ArenaVolumetrics")
    cam_obj, fg_top_y, fg_top_z, fg_bot_y, fg_bot_z = setup_base_camera(scene)
    setup_hdri_world(scene, "blue_lagoon_night", strength=0.34, rot_z_deg=25.0, color_tint=(0.30, 0.70, 1.0))

    mat_wall = make_ph_pbr("CryoWall", "corrugated_iron_02", scale=(0.45, 0.45, 0.45), tint=(0.16, 0.34, 0.54, 1.0), tint_fac=0.80, metallic=0.72, rough_mul=0.66, coat=0.34, bump_strength=0.38)
    mat_panel = pk.make_ambientcg_pbr("CryoPanel", "MetalPlates006", scale=(0.45, 0.45, 0.45), tint=(0.24, 0.46, 0.68, 1.0), tint_fac=0.70, metallic=0.82, rough_mul=0.50, coat=0.45, bump_strength=0.40)
    mat_frost_floor = pk.make_ambientcg_pbr("CryoFloor", "Ice003", scale=(0.34, 0.34, 0.34), tint=(0.18, 0.38, 0.56, 1.0), tint_fac=0.76, rough_mul=0.34, coat=0.82, coat_roughness=0.06, bump_strength=0.38)
    mat_frost_cap = pk.make_ambientcg_pbr("CryoFrostCap", "Ice003", scale=(0.55, 0.55, 0.55), tint=(0.76, 0.94, 1.0, 1.0), tint_fac=0.42, rough_mul=0.72, coat=0.45, bump_strength=0.52)
    mat_silver = pk.make_ambientcg_pbr("CryoSilver", "Metal049A", scale=(0.55, 0.55, 0.55), tint=(0.80, 0.90, 1.0, 1.0), tint_fac=0.30, metallic=0.94, rough_mul=0.38, bump_strength=0.22)
    mat_dark_steel = pk.make_ambientcg_pbr("CryoDark", "Metal046B", scale=(0.55, 0.55, 0.55), tint=(0.10, 0.19, 0.32, 1.0), tint_fac=0.84, metallic=0.86, rough_mul=0.56, bump_strength=0.34)
    mat_belt = pk.make_conveyor_rubber_mat("CryoBelt", tint=(0.06, 0.11, 0.17, 1.0))
    mat_cyan = make_principled("CryoCyanGlow", (0.06, 0.90, 1.0, 1.0), roughness=0.12, emission_color=(0.06, 0.90, 1.0, 1.0), emission_strength=3.8)
    mat_vault_glass = pk.make_frosted_glass_mat("CryoVaultGlass", tint=(0.18, 0.72, 0.92, 1.0), frost_scale=8.5)
    mat_ice = make_principled("CryoIceCrystal", (0.62, 0.94, 1.0, 1.0), roughness=0.06, transmission_weight=0.84, coat_weight=0.85, emission_color=(0.24, 0.78, 1.0, 1.0), emission_strength=0.45)
    mat_trim = make_principled("CryoTrim", (0.12, 0.85, 0.98, 1.0), roughness=0.18, coat_weight=0.5, emission_color=(0.10, 0.82, 0.98, 1.0), emission_strength=0.65)
    mat_white_led = make_principled("CryoTaskLight", (0.85, 0.98, 1.0, 1.0), emission_color=(0.85, 0.98, 1.0, 1.0), emission_strength=5.4)
    mat_cryo_sign = make_image_decal_mat("CryoBaySign", os.path.join(TEX_DIR, "cryo_bay_sign.png"), emission_strength=0.22, roughness=0.52)

    t0_z, t1_z, t2_z = 2.85, 1.65, 0.52
    t0_y, v0 = solve_lane_y_for_canvas_v(scene, cam_obj, 0.34, t0_z, y_min=-10.0, y_max=7.2)
    t1_y, v1 = solve_lane_y_for_canvas_v(scene, cam_obj, 0.56, t1_z, y_min=-10.0, y_max=6.5)
    t2_y, v2 = solve_lane_y_for_canvas_v(scene, cam_obj, 0.77, t2_z, y_min=-12.0, y_max=6.0)
    assert abs(v0 - 0.34) < 0.005 and abs(v1 - 0.56) < 0.005 and abs(v2 - 0.77) < 0.005

    add_box("CryoFloor", (32.0, 24.0, 0.4), (0.0, 2.0, -0.2), mat_frost_floor, base_col, bevel=0.0)
    add_box("CryoStripeRear", (26.0, 0.22, 0.02), (0.0, 5.2, 0.01), mat_trim, base_col, bevel=0.0)
    add_box("CryoStripeMid", (26.0, 0.16, 0.02), (0.0, 1.4, 0.01), mat_trim, base_col, bevel=0.0)

    add_box("BackWall", (32.0, 0.6, 11.0), (0.0, 7.6, 5.2), mat_wall, base_col, bevel=0.05)
    add_box("SideWallL", (0.8, 22.0, 11.0), (-11.6, 0.5, 5.2), mat_panel, base_col, bevel=0.05, rot=(0, 0, math.radians(-8)))
    add_box("SideWallR", (0.8, 22.0, 11.0), (11.6, 0.5, 5.2), mat_panel, base_col, bevel=0.05, rot=(0, 0, math.radians(8)))

    for px in [-8.2, -3.2, 3.2, 8.2]:
        add_box(f"CryoPillar_{px}", (0.98, 0.92, 10.5), (px, 7.1, 5.0), mat_panel, base_col, bevel=0.04)
        add_cyl(f"CoolantTank_{px}", 0.28, 3.6, (px, 6.52, 4.45), (0, 0, 0), mat_cyan, base_col, segments=24, bevel=0.02)
        add_cyl(f"CoolantCapTop_{px}", 0.36, 0.28, (px, 6.52, 6.25), (0, 0, 0), mat_silver, base_col, segments=24)
        add_cyl(f"CoolantCapBot_{px}", 0.36, 0.28, (px, 6.52, 2.65), (0, 0, 0), mat_silver, base_col, segments=24)
        add_point_light(scene, f"CoolantPt_{px}", (px, 5.9, 4.45), 90.0, (0.24, 0.88, 1.0))

    # Center circular armored freezer vault bulkhead with frosted refractive cryo-window + backlit turbine blades
    add_cyl("VaultOuterRing", 1.98, 0.55, (0.0, 7.15, 4.75), (math.radians(90), 0, 0), mat_silver, base_col, segments=36, bevel=0.04)
    add_cyl("VaultDoorDisc", 1.65, 0.42, (0.0, 7.12, 4.75), (math.radians(90), 0, 0), mat_dark_steel, base_col, segments=36, bevel=0.03)
    add_torus("VaultGlowRing", 1.32, 0.08, (0.0, 6.96, 4.75), (math.radians(90), 0, 0), mat_cyan, base_col, major_seg=40)
    add_cyl("VaultFrostPane", 1.38, 0.08, (0.0, 6.86, 4.75), (math.radians(90), 0, 0), mat_vault_glass, base_col, segments=36, bevel=0.01)
    add_cyl("VaultCenterHub", 0.44, 0.34, (0.0, 6.72, 4.75), (math.radians(90), 0, 0), mat_silver, base_col, segments=24, bevel=0.02)
    for ang_s in (0, 45, 90, 135):
        add_box(f"VaultSpoke_{ang_s}", (1.85, 0.14, 0.14), (0.0, 6.76, 4.75), mat_silver, base_col, bevel=0.02, rot=(0, math.radians(ang_s), 0))
    add_point_light(scene, "VaultBackGlow", (0.0, 6.5, 4.75), 240.0, (0.14, 0.86, 1.0), radius=0.45)

    # Frosted chemical drums, cryo utility boxes, and refractive crystal shards at outer flanks
    for side, cx in [("L", -9.4), ("R", 9.4)]:
        add_cone(f"IceShardA_{side}", 0.55, 0.05, 2.0, (cx, 5.6, 1.0), (0.15, -0.18 if side == "L" else 0.18, 0.2), mat_ice, base_col, segments=6)
        add_cone(f"IceShardB_{side}", 0.42, 0.04, 1.45, (cx * 0.92, 4.9, 0.72), (-0.1, 0.22 if side == "L" else -0.22, -0.4), mat_ice, base_col, segments=6)
    place_ph_model("CryoDrumL1", "Barrel_02", (-6.2, 6.1, 0.0), 1.32, (0, 0, 22), base_col)
    place_ph_model("CryoDrumL2", "Barrel_02", (-5.0, 6.2, 0.0), 1.28, (0, 0, -40), base_col)
    place_ph_model("CryoDrumR1", "Barrel_02", (6.2, 6.1, 0.0), 1.32, (0, 0, -25), base_col)
    place_ph_model("CryoUtilityL", "utility_box_01", (-5.8, 6.65, 3.6), 1.20, (0, 0, 0), base_col)
    place_ph_model("CryoUtilityR", "utility_box_01", (5.8, 6.65, 3.6), 1.20, (0, 0, 0), base_col)

    build_conveyor("CryoTier0", t0_y, t0_z, 22.0, mat_silver, mat_belt, mat_trim, mat_dark_steel, mat_cyan, base_col, hood_height=0.88)
    build_conveyor("CryoTier1", t1_y, t1_z, 23.2, mat_silver, mat_belt, mat_trim, mat_dark_steel, mat_cyan, base_col, hood_height=0.88)
    build_conveyor("CryoTier2", t2_y, t2_z, 24.5, mat_silver, mat_belt, mat_trim, mat_dark_steel, mat_cyan, base_col, hood_height=0.88)

    build_tunnel_hood(scene, cam_obj, "CryoTunnelTop", 0.38, 0.62, t0_y, t0_z, mat_panel, mat_silver, mat_cyan, mid_col, mat_roof=mat_frost_cap)
    build_tunnel_hood(scene, cam_obj, "CryoBaffleBotL", 0.18, 0.34, t2_y, t2_z, mat_panel, mat_silver, mat_cyan, mid_col, mat_roof=mat_frost_cap)
    build_tunnel_hood(scene, cam_obj, "CryoBaffleBotR", 0.66, 0.82, t2_y, t2_z, mat_panel, mat_silver, mat_cyan, mid_col, mat_roof=mat_frost_cap)

    for lx in [-5.8, 0.0, 5.8]:
        add_box(f"TaskLampHousing_{lx}", (3.4, 0.65, 0.26), (lx, 2.8, 6.9), mat_dark_steel, base_col, bevel=0.03)
        add_box(f"TaskLampTube_{lx}", (3.1, 0.36, 0.10), (lx, 2.8, 6.76), mat_white_led, base_col, bevel=0.01)

    add_box("FG_TopGantry", (26.0, 0.75, 0.65), (0.0, fg_top_y, fg_top_z + 0.16), mat_dark_steel, fg_col, bevel=0.05)
    add_box("FG_TopCyanTrim", (24.0, 0.20, 0.12), (0.0, fg_top_y - 0.35, fg_top_z - 0.14), mat_trim, fg_col, bevel=0.02)
    add_box("FG_BottomChuteLip", (26.0, 0.85, 0.45), (0.0, fg_bot_y, fg_bot_z - 0.18), mat_dark_steel, fg_col, bevel=0.05)
    add_box("FG_BottomSilverTrim", (25.0, 0.30, 0.14), (0.0, fg_bot_y + 0.30, fg_bot_z + 0.02), mat_silver, fg_col, bevel=0.02)

    # Cold cryogenic mist + Voronoi ice-refraction gobo + shaped softboxes
    pk.add_volumetric_haze_box(scene, "CryoColdMist", (0.0, 5.2, 3.6), (26.0, 8.5, 7.5), density=0.0052, color=(0.56, 0.90, 1.0, 1.0), anisotropy=0.58, collection=vol_col)
    pk.add_shaped_area_light(scene, "CryoKeyL", (-5.5, 1.5, 8.2), (-4.0, 2.2, 1.2), 760.0, 4.0, temperature=9200.0, spread_deg=60.0)
    pk.add_shaped_area_light(scene, "CryoKeyR", (5.5, 1.5, 8.2), (4.0, 2.2, 1.2), 760.0, 4.0, temperature=8800.0, spread_deg=60.0)
    pk.add_shaped_area_light(scene, "CryoFrontFill", (0.0, -10.5, 5.5), (0.0, 2.5, 2.2), 240.0, 5.2, temperature=7800.0, spread_deg=82.0)
    pk.add_gobo_spot(scene, "CryoIceCaustic", (0.0, 2.2, 9.4), (0.0, 3.6, 1.0), 580.0, spot_deg=66.0, temperature=9600.0, gobo_type="VORONOI", gobo_scale=5.2, gobo_min=0.22)

    configure_and_render(scene, base_col, mid_col, fg_col, "cryo_arena.blend", "arena_cryo_base.png", "arena_cryo_mid.png", "arena_cryo_fg.png", glare_threshold=1.22, glare_strength=0.34)
    print("CRYO_ARENA_COMPLETE")


# =========================================================================
# 3. OVERCLOCK FOUNDRY (`foundry`) — AmbientCG Soot Brick/Rust, Crusted Molten Slag, Detailed Brass Pressure Gauge
# =========================================================================
def build_foundry():
    clear_scene()
    reset_model_cache()
    scene = bpy.context.scene
    enable_optix_gpu(scene)
    base_col, mid_col, fg_col = make_cols(scene, with_mid=True)
    vol_col = bpy.data.collections.get("ArenaVolumetrics")
    cam_obj, fg_top_y, fg_top_z, fg_bot_y, fg_bot_z = setup_base_camera(scene)
    setup_hdri_world(scene, "aarfontein_dusk", strength=0.24, rot_z_deg=70.0, color_tint=(1.0, 0.50, 0.20))

    mat_brick = pk.make_ambientcg_pbr("FoundryWall", "Bricks075A", scale=(0.42, 0.42, 0.42), tint=(0.36, 0.28, 0.24, 1.0), tint_fac=0.72, rough_mul=1.08, bump_strength=0.58)
    mat_dark_iron = pk.make_ambientcg_pbr("FoundryIron", "Rust004", scale=(0.48, 0.48, 0.48), tint=(0.24, 0.20, 0.20, 1.0), tint_fac=0.80, metallic=0.88, rough_mul=0.64, bump_strength=0.46)
    mat_floor = pk.make_ambientcg_pbr("FoundryFloor", "Concrete034", scale=(0.30, 0.30, 0.30), tint=(0.11, 0.09, 0.085, 1.0), tint_fac=0.86, rough_mul=0.68, coat=0.34, coat_roughness=0.14, bump_strength=0.38)
    mat_brass = pk.make_ambientcg_pbr("FoundryBrass", "Metal049A", scale=(0.55, 0.55, 0.55), tint=(0.94, 0.64, 0.22, 1.0), tint_fac=0.86, metallic=0.94, rough_mul=0.42, bump_strength=0.24)
    mat_belt = pk.make_conveyor_rubber_mat("FoundryBelt", tint=(0.08, 0.06, 0.05, 1.0))
    mat_hazard = make_principled("FoundryHazard", (1.0, 0.54, 0.06, 1.0), roughness=0.25, coat_weight=0.40, emission_color=(1.0, 0.48, 0.04, 1.0), emission_strength=0.40)
    # Real cracked basalt slag with glowing molten fissures (no more flat blown-out white hockey pucks!)
    mat_molten = pk.make_molten_slag_mat("MoltenCore", scale=6.2, emission_strength=6.8)
    mat_furnace_fire = pk.make_molten_slag_mat("FurnaceFirebox", scale=4.8, emission_strength=7.4)
    mat_dial_face = pk.make_warm_window_mat("FoundryDialFace", inner_color=(0.98, 0.80, 0.46, 1.0), outer_color=(0.42, 0.24, 0.08, 1.0), emission_strength=1.15, stripe_scale=6.0)
    mat_amber = make_principled("FoundryBeacon", (1.0, 0.70, 0.12, 1.0), emission_color=(1.0, 0.70, 0.12, 1.0), emission_strength=3.8)
    mat_warm_light = make_principled("FoundryTaskLight", (1.0, 0.88, 0.70, 1.0), emission_color=(1.0, 0.86, 0.66, 1.0), emission_strength=4.8)
    mat_foundry_sign = make_image_decal_mat("FoundryBaySign", os.path.join(TEX_DIR, "foundry_bay_sign.png"), emission_strength=0.22, roughness=0.58)
    mat_haz = make_image_decal_mat("FoundryHazStripe", os.path.join(TEX_DIR, "tactical_hazard.png"), emission_strength=0.05, roughness=0.56)

    add_box("FoundryFloor", (32.0, 24.0, 0.4), (0.0, 2.0, -0.2), mat_floor, base_col, bevel=0.0)
    add_decal_quad("FloorHazRear", 24.0, 0.34, (0.0, 5.2, 0.015), (math.radians(-90), 0, 0), mat_haz, base_col, u_rep=14.0, v_rep=1.0)
    add_decal_quad("FloorHazMid", 24.0, 0.24, (0.0, 1.4, 0.015), (math.radians(-90), 0, 0), mat_haz, base_col, u_rep=14.0, v_rep=1.0)

    add_box("BackWall", (32.0, 0.6, 11.0), (0.0, 7.6, 5.2), mat_brick, base_col, bevel=0.05)
    add_box("SideWallL", (0.8, 22.0, 11.0), (-11.6, 0.5, 5.2), mat_dark_iron, base_col, bevel=0.05, rot=(0, 0, math.radians(-8)))
    add_box("SideWallR", (0.8, 22.0, 11.0), (11.6, 0.5, 5.2), mat_dark_iron, base_col, bevel=0.05, rot=(0, 0, math.radians(8)))

    for px in [-8.4, -2.9, 2.9, 8.4]:
        add_box(f"IronPillar_{px}", (0.92, 0.96, 10.5), (px, 7.1, 5.0), mat_dark_iron, base_col, bevel=0.04)
        add_cyl(f"BrassPipe_{px}", 0.22, 9.6, (px + 0.52, 6.65, 4.8), (0, 0, 0), mat_brass, base_col, segments=20, bevel=0.01)

    for fx in [-5.6, 5.6]:
        add_box(f"FurnaceFrame_{fx}", (3.4, 0.48, 3.1), (fx, 7.15, 3.6), mat_dark_iron, base_col, bevel=0.05)
        add_box(f"FurnaceGlow_{fx}", (2.7, 0.14, 2.4), (fx, 6.94, 3.6), mat_furnace_fire, base_col, bevel=0.02)
        for bx in [-0.95, -0.32, 0.32, 0.95]:
            add_box(f"FurnaceBar_{fx}_{bx}", (0.14, 0.16, 2.55), (fx + bx, 6.76, 3.6), mat_dark_iron, base_col, bevel=0.02)
        add_box(f"FurnaceBrassTrim_{fx}", (3.55, 0.24, 0.22), (fx, 6.82, 5.15), mat_brass, base_col, bevel=0.02)
        add_point_light(scene, f"FurnaceFirePt_{fx}", (fx, 5.8, 3.4), 420.0, (1.0, 0.40, 0.08), radius=0.45)

    # Riveted brass boiler tank + recessed industrial pressure gauge (bezel, tick marks, center cap, dial face)
    add_cyl("BoilerTank", 1.15, 3.6, (0.0, 6.85, 3.55), (0, 0, 0), mat_brass, base_col, segments=32, bevel=0.04)
    add_torus("BoilerDialBezel", 0.60, 0.075, (0.0, 5.62, 3.85), (math.radians(90), 0, 0), mat_dark_iron, base_col, major_seg=32)
    add_cyl("BoilerDial", 0.56, 0.14, (0.0, 5.68, 3.85), (math.radians(90), 0, 0), mat_dial_face, base_col, segments=28, bevel=0.01)
    for ti in range(8):
        tang = math.radians(-135 + ti * 38.5)
        tx_t = math.sin(tang) * 0.44
        tz_t = math.cos(tang) * 0.44
        add_cyl(f"BoilerTick_{ti}", 0.032, 0.06, (tx_t, 5.58, 3.85 + tz_t), (math.radians(90), 0, 0), mat_dark_iron, base_col, segments=10, bevel=0.005)
    add_cyl("BoilerCapNut", 0.09, 0.12, (0.0, 5.55, 3.85), (math.radians(90), 0, 0), mat_brass, base_col, segments=16, bevel=0.01)
    add_box("BoilerNeedle", (0.065, 0.08, 0.44), (0.11, 5.56, 3.94), mat_dark_iron, base_col, bevel=0.01, rot=(0, math.radians(-36), 0))

    # Real weathered iron drums & industrial tool chest along back foundry wall
    place_ph_model("FoundryDrumL", "Barrel_01", (-7.1, 5.9, 0.0), 1.32, (0, 0, 35), base_col)
    place_ph_model("FoundryDrumR", "Barrel_01", (7.1, 5.9, 0.0), 1.32, (0, 0, -28), base_col)
    place_ph_model("FoundryChestR", "metal_tool_chest", (4.5, 6.1, 0.0), 1.30, (0, 0, -14), base_col)
    place_ph_model("FoundryCrateL", "old_military_crate", (-4.4, 6.1, 0.0), 0.92, (0, 0, 12), base_col)

    # Exact calibrated Foundry belts (Base flat v=0.58, Mid diagonal brass overpass v=0.38->0.78)
    build_sloped_conveyor(scene, cam_obj, "FoundryFlatBase", 0.58, 0.58, 18.6, mat_brass, mat_belt, mat_hazard, mat_dark_iron, mat_amber, base_col)
    build_sloped_conveyor(scene, cam_obj, "FoundryBrassOverpass", 0.38, 0.78, 15.6, mat_brass, mat_belt, mat_hazard, mat_dark_iron, mat_amber, mid_col, with_under_shield=True)

    # Dual glowing Molten Smelter Launch Shafts
    shaft_pts = [
        ("L", unproject_uv_at_cam_depth(scene, cam_obj, 0.32, 0.72, 16.5)),
        ("R", unproject_uv_at_cam_depth(scene, cam_obj, 0.68, 0.42, 19.2)),
    ]
    for tag, sp in shaft_pts:
        add_cyl(f"ShaftBase_{tag}", 0.84, max(0.6, sp.z), (sp.x, sp.y, sp.z * 0.5), (0, 0, 0), mat_dark_iron, base_col, segments=28, bevel=0.04)
        add_cyl(f"ShaftCollar_{tag}", 0.92, 0.22, (sp.x, sp.y, sp.z - 0.08), (0, 0, 0), mat_brass, base_col, segments=28, bevel=0.03)
        add_cyl(f"ShaftHazardBand_{tag}", 0.87, 0.14, (sp.x, sp.y, max(0.2, sp.z - 0.38)), (0, 0, 0), mat_hazard, base_col, segments=28, bevel=0.02)
        add_cyl(f"ShaftMoltenCore_{tag}", 0.62, 0.10, (sp.x, sp.y, sp.z + 0.04), (0, 0, 0), mat_molten, base_col, segments=24, bevel=0.01)
        add_point_light(scene, f"ShaftPt_{tag}", (sp.x, sp.y, sp.z + 0.45), 180.0, (1.0, 0.44, 0.10))

    for lx in [-5.8, 0.0, 5.8]:
        add_box(f"TaskLampHousing_{lx}", (3.4, 0.65, 0.26), (lx, 2.8, 6.9), mat_dark_iron, base_col, bevel=0.03)
        add_box(f"TaskLampTube_{lx}", (3.1, 0.36, 0.10), (lx, 2.8, 6.76), mat_warm_light, base_col, bevel=0.01)

    add_box("FG_TopGantry", (26.0, 0.75, 0.65), (0.0, fg_top_y, fg_top_z + 0.16), mat_dark_iron, fg_col, bevel=0.05)
    add_box("FG_TopHazardTrim", (24.0, 0.20, 0.12), (0.0, fg_top_y - 0.35, fg_top_z - 0.14), mat_hazard, fg_col, bevel=0.02)
    add_box("FG_BottomChuteLip", (26.0, 0.85, 0.45), (0.0, fg_bot_y, fg_bot_z - 0.18), mat_dark_iron, fg_col, bevel=0.05)
    add_box("FG_BottomBrassTrim", (25.0, 0.30, 0.14), (0.0, fg_bot_y + 0.30, fg_bot_z + 0.02), mat_brass, fg_col, bevel=0.02)

    # Foundry ember smoke haze + raking warm industrial softboxes & grate gobo
    pk.add_volumetric_haze_box(scene, "FoundrySmokeHaze", (0.0, 5.5, 3.6), (26.0, 8.5, 7.5), density=0.0048, color=(1.0, 0.64, 0.38, 1.0), anisotropy=0.58, collection=vol_col)
    pk.add_shaped_area_light(scene, "FoundryKeyL", (-5.5, 1.5, 8.2), (-4.0, 2.2, 1.2), 740.0, 4.0, temperature=3200.0, spread_deg=60.0)
    pk.add_shaped_area_light(scene, "FoundryKeyR", (5.5, 1.5, 8.2), (4.0, 2.2, 1.2), 740.0, 4.0, temperature=3400.0, spread_deg=60.0)
    pk.add_shaped_area_light(scene, "FoundryFrontFill", (0.0, -10.5, 5.5), (0.0, 2.5, 2.2), 220.0, 5.2, temperature=5200.0, spread_deg=82.0)
    pk.add_gobo_spot(scene, "FoundryGrateGobo", (0.0, 2.0, 9.6), (0.0, 3.8, 1.0), 560.0, spot_deg=68.0, temperature=3100.0, gobo_type="WAVE", gobo_scale=5.4, gobo_min=0.22)

    configure_and_render(scene, base_col, mid_col, fg_col, "foundry_arena.blend", "arena_foundry_base.png", "arena_foundry_mid.png", "arena_foundry_fg.png", glare_threshold=1.18, glare_strength=0.38, glare_size=0.74)
    print("FOUNDRY_ARENA_COMPLETE")


# =========================================================================
# 4. CYBER NEON LAB (`neon`) — AmbientCG MetalPlates006 & Wet Cyber Asphalt, Layered Quantum Gate & Fog Glow
# =========================================================================
def build_neon():
    clear_scene()
    reset_model_cache()
    scene = bpy.context.scene
    enable_optix_gpu(scene)
    base_col, mid_col, fg_col = make_cols(scene, with_mid=True)
    vol_col = bpy.data.collections.get("ArenaVolumetrics")
    cam_obj, fg_top_y, fg_top_z, fg_bot_y, fg_bot_z = setup_base_camera(scene)
    setup_hdri_world(scene, "moon_lab", strength=0.24, rot_z_deg=40.0, color_tint=(0.30, 0.24, 0.72))

    mat_wall = pk.make_ambientcg_pbr("NeonWall", "MetalPlates006", scale=(0.42, 0.42, 0.42), tint=(0.12, 0.14, 0.26, 1.0), tint_fac=0.86, metallic=0.80, rough_mul=0.70, coat=0.14, bump_strength=0.42)
    mat_floor = pk.make_ambientcg_pbr("NeonFloor", "Asphalt026C", scale=(0.32, 0.32, 0.32), tint=(0.08, 0.10, 0.18, 1.0), tint_fac=0.88, rough_mul=0.58, coat=0.34, coat_roughness=0.20, bump_strength=0.34)
    mat_chrome = pk.make_ambientcg_pbr("DarkChrome", "Metal049A", scale=(0.55, 0.55, 0.55), tint=(0.48, 0.54, 0.68, 1.0), tint_fac=0.48, metallic=0.92, rough_mul=0.52, bump_strength=0.24)
    mat_rack = pk.make_ambientcg_pbr("ServerRack", "DiamondPlate008C", scale=(0.75, 0.75, 0.75), tint=(0.11, 0.13, 0.20, 1.0), tint_fac=0.90, metallic=0.88, rough_mul=0.58, bump_strength=0.44)
    mat_belt = pk.make_conveyor_rubber_mat("NeonBelt", tint=(0.05, 0.06, 0.10, 1.0))
    # Vivid perimeter neon (side racks, foreground edge trim) vs tamed center lane-adjacent accents for target contrast
    mat_magenta = make_principled("NeonMagenta", (0.95, 0.14, 0.88, 1.0), roughness=0.16, emission_color=(0.95, 0.14, 0.88, 1.0), emission_strength=4.2)
    mat_cyan = make_principled("NeonCyan", (0.05, 0.92, 1.0, 1.0), roughness=0.14, emission_color=(0.05, 0.92, 1.0, 1.0), emission_strength=4.4)
    mat_magenta_soft = make_principled("NeonMagentaSoft", (0.76, 0.12, 0.72, 1.0), roughness=0.22, emission_color=(0.82, 0.12, 0.78, 1.0), emission_strength=1.55)
    mat_cyan_soft = make_principled("NeonCyanSoft", (0.05, 0.72, 0.84, 1.0), roughness=0.20, emission_color=(0.06, 0.76, 0.90, 1.0), emission_strength=1.65)
    mat_magenta_ring = make_principled("NeonMagentaRing", (0.92, 0.14, 0.86, 1.0), roughness=0.18, emission_color=(0.92, 0.14, 0.86, 1.0), emission_strength=2.5)
    mat_cyan_ring = make_principled("NeonCyanRing", (0.06, 0.88, 1.0, 1.0), roughness=0.16, emission_color=(0.06, 0.88, 1.0, 1.0), emission_strength=2.6)
    # Deep obsidian-violet portal core so bots on the upper/crossing lanes pop cleanly while outer rings glow!
    mat_portal_core = pk.make_warm_window_mat("QuantumCore", inner_color=(0.18, 0.06, 0.44, 1.0), outer_color=(0.015, 0.008, 0.04, 1.0), emission_strength=0.42, stripe_scale=3.4)
    mat_task_led = make_principled("NeonTaskLight", (0.86, 0.95, 1.0, 1.0), emission_color=(0.86, 0.95, 1.0, 1.0), emission_strength=3.2)
    mat_neon_sign = make_image_decal_mat("NeonBaySign", os.path.join(TEX_DIR, "neon_bay_sign.png"), emission_strength=0.42, roughness=0.68)

    add_box("NeonFloor", (32.0, 24.0, 0.4), (0.0, 2.0, -0.2), mat_floor, base_col, bevel=0.0)
    add_box("NeonGridRear", (26.0, 0.12, 0.02), (0.0, 5.2, 0.01), mat_magenta_soft, base_col, bevel=0.0)
    add_box("NeonGridMid", (26.0, 0.10, 0.02), (0.0, 1.4, 0.01), mat_cyan_soft, base_col, bevel=0.0)

    add_box("BackWall", (32.0, 0.6, 11.0), (0.0, 7.6, 5.2), mat_wall, base_col, bevel=0.05)
    add_box("SideWallL", (0.8, 22.0, 11.0), (-11.6, 0.5, 5.2), mat_rack, base_col, bevel=0.05, rot=(0, 0, math.radians(-8)))
    add_box("SideWallR", (0.8, 22.0, 11.0), (11.6, 0.5, 5.2), mat_rack, base_col, bevel=0.05, rot=(0, 0, math.radians(8)))

    for idx, px in enumerate([-8.6, -5.4, 5.4, 8.6]):
        add_box(f"ServerRack_{px}", (1.75, 0.85, 8.6), (px, 7.0, 4.3), mat_rack, base_col, bevel=0.04)
        add_box(f"RackFrame_{px}", (1.82, 0.14, 8.7), (px, 6.58, 4.3), mat_chrome, base_col, bevel=0.02)
        led_mat = mat_cyan if idx % 2 == 0 else mat_magenta
        for r_z in [2.2, 3.3, 4.4, 5.5]:
            add_box(f"RackBlade_{px}_{r_z}", (1.28, 0.08, 0.09), (px, 6.50, r_z), led_mat, base_col, bevel=0.008)

    gate_y, gate_z = 6.20, 3.95
    add_torus("QuantumGateOuterFrame", 2.30, 0.28, (0.0, gate_y, gate_z), (math.radians(90), 0, 0), mat_rack, base_col, major_seg=6, minor_seg=12)
    add_torus("QuantumGateMagentaRing", 2.02, 0.068, (0.0, gate_y - 0.22, gate_z), (math.radians(90), 0, 0), mat_magenta_ring, base_col, major_seg=48)
    add_torus("QuantumGateCyanRing", 1.54, 0.058, (0.0, gate_y - 0.26, gate_z), (math.radians(90), 0, 0), mat_cyan_ring, base_col, major_seg=40)
    add_torus("QuantumGateInnerRing", 1.02, 0.042, (0.0, gate_y - 0.18, gate_z), (math.radians(90), 0, 0), mat_magenta_soft, base_col, major_seg=36)
    add_cyl("QuantumGateField", 1.88, 0.06, (0.0, gate_y + 0.08, gate_z), (math.radians(90), 0, 0), mat_portal_core, base_col, segments=36, bevel=0.01)
    add_point_light(scene, "QuantumGatePt", (0.0, gate_y - 1.2, gate_z), 115.0, (0.62, 0.22, 0.96), radius=0.65)

    # Wall-mounted electrical conduits & steel mounting rails grounding utility boxes cleanly onto rear bulkhead
    for bx_p in (-3.5, 3.5):
        add_box(f"ConduitRail_{bx_p}", (0.85, 0.16, 4.4), (bx_p, 7.18, 2.2), mat_rack, base_col, bevel=0.02)
        add_cyl(f"ConduitPipe_{bx_p}", 0.055, 6.2, (bx_p, 7.05, 3.1), (0, 0, 0), mat_chrome, base_col, segments=12, bevel=0.005)
    place_ph_model("LabPowerL", "power_box_01", (-3.5, 6.72, 2.85), 1.28, (0, 0, 0), base_col)
    place_ph_model("LabPowerR", "utility_box_01", (3.5, 6.72, 2.95), 1.24, (0, 0, 0), base_col)
    place_ph_model("LabCrateL", "plastic_crate_02", (-6.8, 5.7, 0.0), 0.78, (0, 0, 15), base_col)
    place_ph_model("LabCrateR", "plastic_crate_02", (6.8, 5.7, 0.0), 0.78, (0, 0, -22), base_col)

    # Exact calibrated Neon Lab tracks: Lane 0 flat top + X-crossing diagonal interchange!
    build_sloped_conveyor(scene, cam_obj, "NeonTopFlat", 0.33, 0.33, 19.6, mat_chrome, mat_belt, mat_magenta_soft, mat_rack, mat_cyan, base_col)
    build_sloped_conveyor(scene, cam_obj, "NeonDiagLow", 0.48, 0.78, 18.2, mat_chrome, mat_belt, mat_cyan_soft, mat_rack, mat_magenta, base_col)
    build_sloped_conveyor(scene, cam_obj, "NeonDiagCrossOver", 0.78, 0.48, 15.6, mat_chrome, mat_belt, mat_magenta_soft, mat_rack, mat_cyan_soft, mid_col, with_under_shield=True)

    for lx in [-5.8, 0.0, 5.8]:
        add_box(f"TaskLampHousing_{lx}", (3.4, 0.65, 0.26), (lx, 2.8, 6.9), mat_rack, base_col, bevel=0.03)
        add_box(f"TaskLampTube_{lx}", (3.1, 0.34, 0.10), (lx, 2.8, 6.76), mat_task_led, base_col, bevel=0.01)

    add_box("FG_TopGantry", (26.0, 0.75, 0.65), (0.0, fg_top_y, fg_top_z + 0.16), mat_rack, fg_col, bevel=0.05)
    add_box("FG_TopNeonTrim", (24.0, 0.20, 0.12), (0.0, fg_top_y - 0.35, fg_top_z - 0.14), mat_magenta, fg_col, bevel=0.02)
    add_box("FG_BottomChuteLip", (26.0, 0.85, 0.45), (0.0, fg_bot_y, fg_bot_z - 0.18), mat_rack, fg_col, bevel=0.05)
    add_box("FG_BottomChromeTrim", (25.0, 0.30, 0.14), (0.0, fg_bot_y + 0.30, fg_bot_z + 0.02), mat_chrome, fg_col, bevel=0.02)

    # Subtle edge-focused synthwave mist + softer center illumination so bots read cleanly like Depot
    pk.add_volumetric_haze_box(scene, "NeonLabMist", (0.0, 5.6, 3.6), (26.0, 7.5, 7.5), density=0.0030, color=(0.56, 0.38, 0.92, 1.0), anisotropy=0.52, collection=vol_col)
    pk.add_shaped_area_light(scene, "NeonKeyL", (-6.2, 1.5, 8.2), (-4.4, 2.2, 1.0), 480.0, 4.6, color=(0.50, 0.88, 1.0), spread_deg=60.0)
    pk.add_shaped_area_light(scene, "NeonKeyR", (6.2, 1.5, 8.2), (4.4, 2.2, 1.0), 480.0, 4.6, color=(0.98, 0.50, 1.0), spread_deg=60.0)
    pk.add_shaped_area_light(scene, "NeonFrontFill", (0.0, -10.5, 5.5), (0.0, 2.5, 2.2), 185.0, 5.4, color=(0.72, 0.80, 1.0), spread_deg=80.0)
    pk.add_gobo_spot(scene, "NeonCyberGobo", (0.0, 2.0, 9.6), (0.0, 3.5, 1.0), 280.0, spot_deg=66.0, color=(0.24, 0.90, 1.0), gobo_type="WAVE", gobo_scale=7.5, gobo_min=0.22)

    configure_and_render(scene, base_col, mid_col, fg_col, "neon_arena.blend", "arena_neon_base.png", "arena_neon_mid.png", "arena_neon_fg.png", glare_threshold=1.45, glare_strength=0.24, glare_size=0.68)
    print("NEON_ARENA_COMPLETE")


# =========================================================================
# 5. BIO-DOME NURSERY (`greenhouse`) — AmbientCG Moss/Brick/Cedar, Condensation Glass, Dappled Leaf-Canopy Gobo
# =========================================================================
def build_greenhouse():
    clear_scene()
    reset_model_cache()
    scene = bpy.context.scene
    enable_optix_gpu(scene)
    base_col, mid_col, fg_col = make_cols(scene, with_mid=True)
    vol_col = bpy.data.collections.get("ArenaVolumetrics")
    cam_obj, fg_top_y, fg_top_z, fg_bot_y, fg_bot_z = setup_base_camera(scene)
    setup_hdri_world(scene, "clarens_night_02", strength=0.44, rot_z_deg=15.0, color_tint=(0.30, 0.60, 0.72))

    mat_floor = pk.make_ambientcg_pbr("BioSlateFloor", "Bricks075A", scale=(0.32, 0.32, 0.32), tint=(0.16, 0.22, 0.18, 1.0), tint_fac=0.82, rough_mul=0.52, coat=0.45, coat_roughness=0.10, bump_strength=0.48)
    mat_moss_wall = pk.make_ambientcg_pbr("BioMossBrick", "Moss002", scale=(0.45, 0.45, 0.45), tint=(0.56, 0.74, 0.56, 1.0), tint_fac=0.48, rough_mul=1.05, bump_strength=0.62)
    mat_cedar = pk.make_ambientcg_pbr("BioCedarWood", "Wood066", scale=(0.45, 0.45, 0.45), tint=(0.64, 0.44, 0.28, 1.0), tint_fac=0.56, rough_mul=0.92, bump_strength=0.50)
    mat_anthracite = pk.make_ambientcg_pbr("BioIron", "Metal046B", scale=(0.65, 0.65, 0.65), tint=(0.16, 0.22, 0.20, 1.0), tint_fac=0.84, metallic=0.86, rough_mul=0.60, bump_strength=0.38)
    mat_copper = pk.make_ambientcg_pbr("BioCopper", "Metal049A", scale=(0.55, 0.55, 0.55), tint=(0.90, 0.48, 0.22, 1.0), tint_fac=0.88, metallic=0.94, rough_mul=0.40, bump_strength=0.22)
    mat_glass = pk.make_frosted_glass_mat("BioGlassDome", tint=(0.12, 0.28, 0.34, 1.0), frost_scale=7.5)
    mat_belt = pk.make_conveyor_rubber_mat("GardenBelt", tint=(0.07, 0.11, 0.09, 1.0))
    mat_grow_amber = make_principled("GrowLampAmber", (1.0, 0.74, 0.30, 1.0), emission_color=(1.0, 0.72, 0.28, 1.0), emission_strength=4.8)
    mat_hydro_mint = make_principled("HydroMintGlow", (0.18, 0.94, 0.58, 1.0), emission_color=(0.18, 0.94, 0.58, 1.0), emission_strength=3.6)
    mat_bio_sign = make_image_decal_mat("BioBaySign", os.path.join(TEX_DIR, "greenhouse_bay_sign.png"), emission_strength=0.18, roughness=0.58)

    add_box("BioFloor", (32.0, 24.0, 0.4), (0.0, 2.0, -0.2), mat_floor, base_col, bevel=0.0)
    add_box("FloorCopperTrim", (26.0, 0.20, 0.02), (0.0, 4.8, 0.01), mat_copper, base_col, bevel=0.0)

    # Condensation conservatory glass panes + exterior botanical silhouettes strictly behind glass (y=11.6) catching twilight rim!
    add_box("GlassWallBack", (32.0, 0.08, 9.5), (0.0, 7.6, 6.2), mat_glass, base_col, bevel=0.0)
    for b_idx, bx_ext in enumerate((-8.0, -4.4, -1.0, 2.2, 5.4, 8.4)):
        place_ph_model(f"ExteriorCanopy_{b_idx}", "potted_plant_04" if b_idx % 2 == 0 else "potted_plant_02", (bx_ext, 11.4, 2.2), 2.4, (0, 0, b_idx * 52), base_col)
    add_box("LowerMossWall", (32.0, 0.8, 2.6), (0.0, 7.5, 1.3), mat_moss_wall, base_col, bevel=0.04)
    add_box("SideWallL", (0.8, 22.0, 11.0), (-11.8, 0.5, 5.2), mat_anthracite, base_col, bevel=0.05, rot=(0, 0, math.radians(-8)))
    add_box("SideWallR", (0.8, 22.0, 11.0), (11.8, 0.5, 5.2), mat_anthracite, base_col, bevel=0.05, rot=(0, 0, math.radians(8)))

    for px in [-9.0, -4.5, 0.0, 4.5, 9.0]:
        add_box(f"DomeRib_{px}", (0.42, 0.55, 10.5), (px, 7.45, 5.2), mat_anthracite, base_col, bevel=0.03)
    for hz in [2.6, 4.8, 7.0]:
        add_box(f"DomeMullion_{hz}", (28.0, 0.35, 0.24), (0.0, 7.48, hz), mat_anthracite, base_col, bevel=0.02)

    build_uv_banner(scene, cam_obj, "BioSign", 0.32, 0.68, 0.068, 0.142, 22.0, mat_copper, mat_bio_sign, base_col)

    # REAL PolyHaven photogrammetry lush potted plants & ferns + mounted commercial hydro grow-light fixtures!
    plant_models = ["potted_plant_01", "potted_plant_02", "potted_plant_04", "fern_02"]
    tube_xs = [-7.8, -4.1, 4.1, 7.8]
    for idx, px in enumerate([-7.2, -2.4, 2.4, 7.2]):
        add_box(f"PlanterTrough_{px}", (3.3, 1.25, 1.05), (px, 6.2, 0.52), mat_cedar, base_col, bevel=0.04)
        add_box(f"PlanterCopperRim_{px}", (3.4, 1.32, 0.12), (px, 6.2, 1.06), mat_copper, base_col, bevel=0.02)
        tx = tube_xs[idx]
        add_cyl(f"HydroTube_{px}", 0.12, 3.1, (tx, 6.55, 2.9), (0, 0, 0), mat_hydro_mint, base_col, segments=20, bevel=0.01)
        # Commercial fixture end-caps & wall mounting struts so tubes never float bare!
        for cap_z in (1.32, 4.48):
            add_cyl(f"HydroCap_{px}_{cap_z}", 0.17, 0.18, (tx, 6.55, cap_z), (0, 0, 0), mat_anthracite, base_col, segments=16, bevel=0.015)
            add_box(f"HydroBracket_{px}_{cap_z}", (0.14, 0.92, 0.12), (tx, 7.00, cap_z), mat_copper, base_col, bevel=0.01)
        add_point_light(scene, f"HydroPt_{px}", (tx, 5.8, 2.8), 115.0, (0.28, 0.96, 0.62))
        for j, ox in enumerate((-0.95, 0.0, 0.95)):
            m_id = plant_models[(idx * 3 + j) % len(plant_models)]
            h_p = 2.05 if m_id != "fern_02" else 1.50
            place_ph_model(f"Botanical_{idx}_{j}", m_id, (px + ox, 6.25, 1.05), h_p, (0, 0, (idx * 55 + j * 90) % 360), base_col)

    # Exact calibrated Bio-Dome tracks: Lane 0 flat (v=0.75, d=17.8) + Mid Ivy Pergola [0.28, 0.52] + Sloped Sun-Terrace Ramp (v=0.48->0.66, d=15.8)
    build_sloped_conveyor(scene, cam_obj, "BioLowTrack", 0.75, 0.75, 17.8, mat_copper, mat_belt, mat_hydro_mint, mat_anthracite, mat_grow_amber, base_col)
    pcx, pcy, pcz, pspan = build_tunnel_hood_at_depth(scene, cam_obj, "BioIvyPergola", 0.28, 0.52, 0.75, 17.8, mat_moss_wall, mat_copper, mat_hydro_mint, mid_col, mat_roof=mat_cedar)
    for fi, fx_off in enumerate((-0.34, 0.0, 0.34)):
        place_ph_model(f"PergolaFern_{fi}", "fern_02", (pcx + fx_off * pspan, pcy + 0.45, pcz - 0.04), 0.72, (0, 0, fi * 70), mid_col)

    build_sloped_conveyor(scene, cam_obj, "BioTerraceRamp", 0.48, 0.66, 15.8, mat_copper, mat_belt, mat_hydro_mint, mat_anthracite, mat_grow_amber, mid_col)

    for lx in [-5.8, 0.0, 5.8]:
        add_box(f"GrowHousing_{lx}", (3.4, 0.65, 0.26), (lx, 2.8, 6.9), mat_anthracite, base_col, bevel=0.03)
        add_box(f"GrowTube_{lx}", (3.1, 0.34, 0.10), (lx, 2.8, 6.76), mat_grow_amber, base_col, bevel=0.01)

    add_box("FG_TopGantry", (26.0, 0.75, 0.65), (0.0, fg_top_y, fg_top_z + 0.16), mat_anthracite, fg_col, bevel=0.05)
    add_box("FG_TopCopperTrim", (24.0, 0.20, 0.12), (0.0, fg_top_y - 0.35, fg_top_z - 0.14), mat_copper, fg_col, bevel=0.02)
    add_box("FG_BottomChuteLip", (26.0, 0.85, 0.45), (0.0, fg_bot_y, fg_bot_z - 0.18), mat_anthracite, fg_col, bevel=0.05)
    add_box("FG_BottomMintTrim", (25.0, 0.30, 0.14), (0.0, fg_bot_y + 0.30, fg_bot_z + 0.02), mat_hydro_mint, fg_col, bevel=0.02)

    # Humid conservatory mist + Light Painter dappled leaf-canopy NOISE gobo!
    pk.add_volumetric_haze_box(scene, "BioHumidMist", (0.0, 5.6, 3.8), (26.0, 8.5, 7.5), density=0.0046, color=(0.76, 0.96, 0.86, 1.0), anisotropy=0.60, collection=vol_col)
    pk.add_shaped_area_light(scene, "BioKeyL", (-5.5, 1.5, 8.2), (-4.0, 2.2, 1.2), 740.0, 4.0, temperature=4200.0, spread_deg=62.0)
    pk.add_shaped_area_light(scene, "BioKeyR", (5.5, 1.5, 8.2), (4.0, 2.2, 1.2), 680.0, 4.0, color=(0.74, 1.0, 0.84), spread_deg=62.0)
    pk.add_shaped_area_light(scene, "BioFrontFill", (0.0, -10.5, 5.5), (0.0, 2.5, 2.2), 230.0, 5.2, temperature=6800.0, spread_deg=82.0)
    pk.add_gobo_spot(scene, "BioCanopyGobo", (0.0, 1.2, 9.6), (0.0, 4.8, 1.2), 720.0, spot_deg=70.0, temperature=4600.0, gobo_type="NOISE", gobo_scale=4.8, gobo_min=0.18)

    configure_and_render(scene, base_col, mid_col, fg_col, "greenhouse_arena.blend", "arena_greenhouse_base.png", "arena_greenhouse_mid.png", "arena_greenhouse_fg.png", glare_threshold=1.25, glare_strength=0.30)
    print("GREENHOUSE_ARENA_COMPLETE")


# =========================================================================
# 6. ORBITAL CARGO DECK (`orbital`) — AmbientCG Aerospace Plates, Atmospheric Exoplanet & Pinpoint Stars
# =========================================================================
def build_orbital():
    clear_scene()
    reset_model_cache()
    scene = bpy.context.scene
    enable_optix_gpu(scene)
    base_col, mid_col, fg_col = make_cols(scene, with_mid=True)
    vol_col = bpy.data.collections.get("ArenaVolumetrics")
    cam_obj, fg_top_y, fg_top_z, fg_bot_y, fg_bot_z = setup_base_camera(scene)
    setup_hdri_world(scene, "moon_lab", strength=0.24, rot_z_deg=55.0, color_tint=(0.24, 0.44, 0.78))

    mat_hull = pk.make_ambientcg_pbr("OrbitalHull", "MetalPlates006", scale=(0.45, 0.45, 0.45), tint=(0.18, 0.24, 0.36, 1.0), tint_fac=0.80, metallic=0.84, rough_mul=0.52, coat=0.28, bump_strength=0.44)
    mat_dark_hull = pk.make_ambientcg_pbr("OrbitalDark", "DiamondPlate008C", scale=(0.72, 0.72, 0.72), tint=(0.12, 0.16, 0.24, 1.0), tint_fac=0.90, metallic=0.88, rough_mul=0.56, bump_strength=0.46)
    mat_titanium = pk.make_ambientcg_pbr("OrbitalTitanium", "Metal049A", scale=(0.55, 0.55, 0.55), tint=(0.66, 0.74, 0.86, 1.0), tint_fac=0.38, metallic=0.94, rough_mul=0.40, bump_strength=0.22)
    mat_deck = pk.make_ambientcg_pbr("OrbitalDeck", "Asphalt026C", scale=(0.32, 0.32, 0.32), tint=(0.12, 0.16, 0.24, 1.0), tint_fac=0.84, rough_mul=0.40, coat=0.62, coat_roughness=0.06, bump_strength=0.30)
    mat_belt = pk.make_conveyor_rubber_mat("MagBelt", tint=(0.06, 0.08, 0.13, 1.0))
    mat_space = make_principled("DeepSpace", (0.003, 0.007, 0.018, 1.0), roughness=0.96)
    # Real atmospheric planet with continents, clouds, shadow terminator & Rayleigh limb glow (zero indoor reflection!)
    mat_planet = pk.make_exoplanet_mat("TealPlanet", ocean_col=(0.012, 0.10, 0.24, 1.0), land_col=(0.05, 0.28, 0.34, 1.0), atmo_col=(0.14, 0.82, 1.0, 1.0), sun_dir=(-0.64, -0.35, 0.68))
    mat_star_cool = make_principled("StarBeadCool", (0.90, 0.96, 1.0, 1.0), emission_color=(0.90, 0.96, 1.0, 1.0), emission_strength=6.5)
    mat_star_warm = make_principled("StarBeadWarm", (1.0, 0.88, 0.70, 1.0), emission_color=(1.0, 0.88, 0.70, 1.0), emission_strength=5.8)
    mat_plasma_cyan = make_principled("PlasmaCyan", (0.08, 0.90, 1.0, 1.0), emission_color=(0.08, 0.90, 1.0, 1.0), emission_strength=4.2)
    mat_amber = make_principled("AirlockAmber", (1.0, 0.66, 0.14, 1.0), emission_color=(1.0, 0.66, 0.14, 1.0), emission_strength=4.0)
    mat_orb_sign = make_image_decal_mat("OrbitalBaySign", os.path.join(TEX_DIR, "orbital_bay_sign.png"), emission_strength=0.35, roughness=0.66)

    add_box("OrbitalDeck", (32.0, 24.0, 0.4), (0.0, 2.0, -0.2), mat_deck, base_col, bevel=0.0)
    add_box("DeckMagStripe", (26.0, 0.18, 0.02), (0.0, 1.4, 0.01), mat_plasma_cyan, base_col, bevel=0.0)

    add_box("StarVoid", (54.0, 0.5, 24.0), (0.0, 20.0, 5.2), mat_space, base_col, bevel=0.0)
    add_sphere("PlanetLimb", 5.8, (4.8, 17.2, 0.2), (1.0, 1.0, 1.0), mat_planet, base_col, segments=64, rings=40)
    rng = random.Random(42)
    for si in range(120):
        add_sphere(f"Star_{si}", rng.uniform(0.012, 0.028), (rng.uniform(-11.5, 11.5), 17.8, rng.uniform(1.6, 6.6)), (1, 1, 1), mat_star_cool if si % 3 != 0 else mat_star_warm, base_col, segments=8, rings=6)

    add_box("LowerBulkhead", (32.0, 0.7, 2.2), (0.0, 7.5, 1.1), mat_hull, base_col, bevel=0.05)
    add_box("UpperHeader", (32.0, 0.7, 2.6), (0.0, 7.5, 8.2), mat_hull, base_col, bevel=0.05)
    add_box("SideWallL", (0.8, 22.0, 11.0), (-11.6, 0.5, 5.2), mat_dark_hull, base_col, bevel=0.05, rot=(0, 0, math.radians(-8)))
    add_box("SideWallR", (0.8, 22.0, 11.0), (11.6, 0.5, 5.2), mat_dark_hull, base_col, bevel=0.05, rot=(0, 0, math.radians(8)))

    for px in [-9.2, -4.4, 4.4, 9.2]:
        add_box(f"ViewportPillar_{px}", (0.64, 0.80, 10.5), (px, 7.25, 5.2), mat_titanium, base_col, bevel=0.04)
    add_box("ViewportSill", (26.0, 0.9, 0.26), (0.0, 7.25, 2.25), mat_titanium, base_col, bevel=0.03)
    add_box("ViewportLintel", (26.0, 0.9, 0.26), (0.0, 7.25, 6.85), mat_titanium, base_col, bevel=0.03)
    build_uv_banner(scene, cam_obj, "OrbitalSign", 0.31, 0.69, 0.062, 0.138, 22.0, mat_titanium, mat_orb_sign, base_col)

    # Space cargo pods & deck crates tucked neatly under viewport bulkhead
    place_ph_model("OrbCargoL", "old_military_crate", (-6.8, 6.2, 0.0), 1.05, (0, 0, 14), base_col)
    place_ph_model("OrbCrateL", "plastic_crate_02", (-5.2, 6.1, 0.0), 0.76, (0, 0, -18), base_col)
    place_ph_model("OrbCrateR", "plastic_crate_01", (6.5, 6.1, 0.0), 0.82, (0, 0, 22), base_col)
    place_ph_model("OrbPowerL", "utility_box_01", (-9.2, 6.6, 2.2), 1.15, (0, 0, 0), base_col)
    place_ph_model("OrbPowerR", "power_box_01", (9.2, 6.6, 2.2), 1.15, (0, 0, 0), base_col)

    # Exact calibrated Orbital X-Crossing Mag-Bridges
    build_sloped_conveyor(scene, cam_obj, "OrbitalMagLow", 0.72, 0.46, 18.4, mat_titanium, mat_belt, mat_plasma_cyan, mat_dark_hull, mat_plasma_cyan, base_col)
    build_sloped_conveyor(scene, cam_obj, "OrbitalMagBridgeOver", 0.46, 0.72, 15.6, mat_titanium, mat_belt, mat_plasma_cyan, mat_dark_hull, mat_amber, mid_col, with_under_shield=True)

    # Dual Octagonal Airlock Launch Hatches
    hatch_pts = [
        ("L", unproject_uv_at_cam_depth(scene, cam_obj, 0.22, 0.46, 19.6)),
        ("R", unproject_uv_at_cam_depth(scene, cam_obj, 0.78, 0.72, 16.5)),
    ]
    for tag, hp in hatch_pts:
        add_cyl(f"AirlockPedestal_{tag}", 0.90, max(0.5, hp.z), (hp.x, hp.y, hp.z * 0.5), (0, 0, 0), mat_dark_hull, base_col, segments=8, bevel=0.04)
        add_cyl(f"AirlockCollar_{tag}", 0.96, 0.18, (hp.x, hp.y, hp.z - 0.08), (0, 0, 0), mat_titanium, base_col, segments=8, bevel=0.03)
        add_torus(f"AirlockBeacon_{tag}", 0.74, 0.065, (hp.x, hp.y, hp.z + 0.04), (0, 0, 0), mat_amber if tag == "L" else mat_plasma_cyan, base_col, major_seg=32)
        add_cyl(f"AirlockPad_{tag}", 0.60, 0.08, (hp.x, hp.y, hp.z + 0.02), (0, 0, 0), mat_plasma_cyan, base_col, segments=16, bevel=0.01)
        add_point_light(scene, f"AirlockPt_{tag}", (hp.x, hp.y, hp.z + 0.5), 155.0, (1.0, 0.66, 0.18) if tag == "L" else (0.14, 0.90, 1.0))

    for lx in [-5.8, 0.0, 5.8]:
        add_box(f"BayLampHousing_{lx}", (3.4, 0.65, 0.26), (lx, 2.8, 6.9), mat_dark_hull, base_col, bevel=0.03)
        add_box(f"BayLampTube_{lx}", (3.1, 0.34, 0.10), (lx, 2.8, 6.76), mat_star_cool, base_col, bevel=0.01)

    add_box("FG_TopGantry", (26.0, 0.75, 0.65), (0.0, fg_top_y, fg_top_z + 0.16), mat_dark_hull, fg_col, bevel=0.05)
    add_box("FG_TopPlasmaTrim", (24.0, 0.20, 0.12), (0.0, fg_top_y - 0.35, fg_top_z - 0.14), mat_plasma_cyan, fg_col, bevel=0.02)
    add_box("FG_BottomChuteLip", (26.0, 0.85, 0.45), (0.0, fg_bot_y, fg_bot_z - 0.18), mat_dark_hull, fg_col, bevel=0.05)
    add_box("FG_BottomTiTrim", (25.0, 0.30, 0.14), (0.0, fg_bot_y + 0.30, fg_bot_z + 0.02), mat_titanium, fg_col, bevel=0.02)

    # Subtle pressurized airlock mist + aerospace gridded softboxes + rib gobo
    pk.add_volumetric_haze_box(scene, "OrbitalDeckHaze", (0.0, 5.2, 3.6), (26.0, 7.5, 7.2), density=0.0032, color=(0.64, 0.86, 1.0, 1.0), collection=vol_col)
    pk.add_shaped_area_light(scene, "OrbitalKeyL", (-5.5, 1.5, 8.2), (-4.0, 2.2, 1.2), 740.0, 4.0, temperature=7600.0, spread_deg=58.0)
    pk.add_shaped_area_light(scene, "OrbitalKeyR", (5.5, 1.5, 8.2), (4.0, 2.2, 1.2), 740.0, 4.0, temperature=7200.0, spread_deg=58.0)
    pk.add_shaped_area_light(scene, "OrbitalFrontFill", (0.0, -10.5, 5.5), (0.0, 2.5, 2.2), 230.0, 5.2, temperature=6800.0, spread_deg=80.0)
    pk.add_gobo_spot(scene, "OrbitalTrussGobo", (0.0, 2.0, 9.6), (0.0, 3.8, 1.0), 480.0, spot_deg=66.0, temperature=7800.0, gobo_type="WAVE", gobo_scale=6.4, gobo_min=0.24)

    configure_and_render(scene, base_col, mid_col, fg_col, "orbital_arena.blend", "arena_orbital_base.png", "arena_orbital_mid.png", "arena_orbital_fg.png", glare_threshold=1.20, glare_strength=0.34)
    print("ORBITAL_ARENA_COMPLETE")


if __name__ == "__main__":
    builders = {
        "--depot": build_depot,
        "--cryo": build_cryo,
        "--foundry": build_foundry,
        "--neon": build_neon,
        "--greenhouse": build_greenhouse,
        "--orbital": build_orbital,
    }
    only = [a for a in sys.argv if a in builders]
    for flag, fn in builders.items():
        if not only or flag in only:
            fn()
