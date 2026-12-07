import json
import math
import os
import random
import sys
import bpy
from mathutils import Euler, Matrix, Vector

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
ROOT_DIR = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
BLEND_DIR = os.path.join(SCRIPT_DIR, "blend")
TEX_DIR = os.path.join(SCRIPT_DIR, "textures")
PH_DIR = os.path.join(ROOT_DIR, "art", "polyhaven")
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
def setup_hdri_world(scene, hdri_id: str, strength: float = 0.45, rot_z_deg: float = 0.0, fallback=(0.02, 0.03, 0.05, 1.0), color_tint=None):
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


def make_ph_pbr(
    name: str,
    tex_id: str,
    scale=(0.35, 0.35, 0.35),
    tint=(1.0, 1.0, 1.0, 1.0),
    tint_fac: float = 0.0,
    rough_mul: float = 1.0,
    bump_strength: float = 0.38,
    metallic: float = 0.0,
    coat: float = 0.0,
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

        # Drive crisp micro-bump directly from luminance/grain (zero BOX-projection tangent artifacts!)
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

        r_mul = nt.nodes.new("ShaderNodeMath")
        r_mul.operation = "MULTIPLY"
        r_mul.use_clamp = True
        r_mul.inputs[1].default_value = rough_mul
        nt.links.new(r_tex.outputs["Color"], r_mul.inputs[0])
        nt.links.new(r_mul.outputs["Value"], bsdf.inputs["Roughness"])
    else:
        bsdf.inputs["Roughness"].default_value = min(0.95, 0.45 * rough_mul)

    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Coat Weight"].default_value = coat
    bsdf.inputs["Coat Roughness"].default_value = 0.12
    return mat


def make_water_mat(name, color=(0.012, 0.065, 0.135, 1.0), bump=0.22):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    tc = nt.nodes.new("ShaderNodeTexCoord")
    n1 = nt.nodes.new("ShaderNodeTexNoise")
    n1.inputs["Scale"].default_value = 3.5
    n1.inputs["Detail"].default_value = 7.0
    w1 = nt.nodes.new("ShaderNodeTexWave")
    w1.wave_type = "BANDS"
    w1.bands_direction = "Y"
    w1.inputs["Scale"].default_value = 5.0
    w1.inputs["Distortion"].default_value = 4.5
    mix_w = nt.nodes.new("ShaderNodeMix")
    mix_w.data_type = "FLOAT"
    mix_w.inputs["Factor"].default_value = 0.45
    bmp = nt.nodes.new("ShaderNodeBump")
    bmp.inputs["Strength"].default_value = bump
    bmp.inputs["Distance"].default_value = 0.045
    nt.links.new(tc.outputs["Object"], n1.inputs["Vector"])
    nt.links.new(tc.outputs["Object"], w1.inputs["Vector"])
    nt.links.new(n1.outputs["Fac"], mix_w.inputs["A"])
    nt.links.new(w1.outputs["Fac"], mix_w.inputs["B"])
    nt.links.new(mix_w.outputs["Result"], bmp.inputs["Height"])
    nt.links.new(bmp.outputs["Normal"], bsdf.inputs["Normal"])
    bsdf.inputs["Base Color"].default_value = color
    bsdf.inputs["Roughness"].default_value = 0.06
    bsdf.inputs["Coat Weight"].default_value = 0.85
    bsdf.inputs["Coat Roughness"].default_value = 0.03
    return mat


def make_image_decal_mat(name, filename, emission_strength=0.0, roughness=0.42):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    tc = nt.nodes.new("ShaderNodeTexCoord")
    tex = nt.nodes.new("ShaderNodeTexImage")
    img_path = os.path.join(TEX_DIR, filename)
    if os.path.exists(img_path):
        tex.image = bpy.data.images.load(img_path, check_existing=True)
    nt.links.new(tc.outputs["UV"], tex.inputs["Vector"])
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = roughness
    if emission_strength > 0:
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Emission Color"])
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


# =========================================================================
# PolyHaven glTF Photogrammetry 3D Prop Importer (with instancing cache!)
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

    # Clear parent transforms & make single-user mesh data before applying transforms and joining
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

    # Remove leftover empties/lights from gltf hierarchy (query live bpy.data.objects)
    for o in list(bpy.data.objects):
        if o not in before and o != joined:
            bpy.data.objects.remove(o, do_unlink=True)

    # Recenter geometry so origin is bottom-center (x=0, y=0, z=0) and height = 1.0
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

    # Unlink template object so only placed instances render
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
# Geometry & Lighting Primitives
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
        mod.segments = 2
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


def add_sphere(name, radius, location, scale, mat, collection, segments=24, rings=16):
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


def add_cone(name, radius1, radius2, depth, location, rot, mat, collection, segments=12):
    bpy.ops.mesh.primitive_cone_add(
        vertices=segments, radius1=radius1, radius2=radius2, depth=depth, location=location, rotation=rot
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


def add_torus(name, major_r, minor_r, location, rot, mat, collection):
    bpy.ops.mesh.primitive_torus_add(
        major_radius=major_r, minor_radius=minor_r, major_segments=36, minor_segments=14, location=location, rotation=rot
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


def add_decal_quad(name, width, height, location, rot, mat, collection, u_rep=1.0, v_rep=1.0):
    hw = width * 0.5
    hh = height * 0.5
    mesh = bpy.data.meshes.new(name)
    verts = [(-hw, 0.0, -hh), (hw, 0.0, -hh), (hw, 0.0, hh), (-hw, 0.0, hh)]
    faces = [(0, 1, 2, 3)]
    mesh.from_pydata(verts, [], faces)
    uv_layer = mesh.uv_layers.new(name="UVMap")
    for loop_idx, uv in enumerate([(0.0, 0.0), (u_rep, 0.0), (u_rep, v_rep), (0.0, v_rep)]):
        uv_layer.data[loop_idx].uv = uv
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = location
    obj.rotation_euler = rot
    obj.data.materials.append(mat)
    collection.objects.link(obj)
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


def add_point_light(scene, name, loc, energy, color=(1.0, 0.78, 0.36), radius=0.18):
    ld = bpy.data.lights.new(name=name, type="POINT")
    ld.energy = energy
    ld.color = color
    ld.shadow_soft_size = radius
    lo = bpy.data.objects.new(name, ld)
    scene.collection.objects.link(lo)
    lo.location = loc
    return lo


# =========================================================================
# Exact Camera & Screen-Space UV Helpers (slot envelopes unchanged!)
# =========================================================================
def setup_base_camera(scene):
    cam_data = bpy.data.cameras.new("RangeCamera")
    cam_data.type = "PERSP"
    cam_data.lens = 52.0
    cam_data.sensor_fit = "HORIZONTAL"
    cam_data.sensor_width = 36.0
    cam_obj = bpy.data.objects.new("RangeCamera", cam_data)
    scene.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    cam_pos = Vector((0.0, -15.5, 6.6))
    cam_target = Vector((0.0, 2.2, 2.0))
    cam_obj.location = cam_pos
    cam_obj.rotation_euler = (cam_target - cam_pos).to_track_quat("-Z", "Y").to_euler()
    bpy.context.view_layer.update()
    return cam_obj


def unproject_uv_at_cam_depth(cam_obj, u, v, d_cam):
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


def build_uv_panel(cam_obj, name, u_min, u_max, v_top, v_bot, d_cam, depth_y, mat, col, bevel=0.03):
    p_tl = unproject_uv_at_cam_depth(cam_obj, u_min, v_top, d_cam)
    p_br = unproject_uv_at_cam_depth(cam_obj, u_max, v_bot, d_cam)
    p_tr = unproject_uv_at_cam_depth(cam_obj, u_max, v_top, d_cam)
    p_bl = unproject_uv_at_cam_depth(cam_obj, u_min, v_bot, d_cam)
    center = 0.25 * (p_tl + p_br + p_tr + p_bl)
    width = (p_tr - p_tl).length
    height = (p_tl - p_bl).length
    return add_box(name, (width, depth_y, height), center, mat, col, bevel=bevel, rot=cam_pitch_euler(cam_obj))


def build_uv_trim(cam_obj, name, u_min, u_max, v_center, thickness_v, d_cam, depth_y, mat, col):
    return build_uv_panel(
        cam_obj, name, u_min, u_max, v_center - thickness_v * 0.5, v_center + thickness_v * 0.5,
        d_cam - 0.06, depth_y, mat, col, bevel=0.015
    )


def build_uv_decal(cam_obj, name, u_min, u_max, v_top, v_bot, d_cam, mat, col, u_rep=1.0, v_rep=1.0):
    p_tl = unproject_uv_at_cam_depth(cam_obj, u_min, v_top, d_cam)
    p_br = unproject_uv_at_cam_depth(cam_obj, u_max, v_bot, d_cam)
    p_tr = unproject_uv_at_cam_depth(cam_obj, u_max, v_top, d_cam)
    p_bl = unproject_uv_at_cam_depth(cam_obj, u_min, v_bot, d_cam)
    center = 0.25 * (p_tl + p_br + p_tr + p_bl)
    width = (p_tr - p_tl).length
    height = (p_tl - p_bl).length
    return add_decal_quad(name, width, height, center, cam_pitch_euler(cam_obj), mat, col, u_rep=u_rep, v_rep=v_rep)


def configure_and_render_3layer(scene, base_col, mid_col, fg_col, blend_name, out_base, out_mid, out_fg):
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 80
    scene.cycles.use_denoising = True
    scene.cycles.pixel_filter_type = "BLACKMAN_HARRIS"
    scene.cycles.filter_width = 1.05
    scene.render.resolution_x = 1920
    scene.render.resolution_y = 1080
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.view_settings.view_transform = "AgX"
    try:
        scene.view_settings.look = "AgX - Medium High Contrast"
    except Exception:
        pass

    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(BLEND_DIR, blend_name))

    base_layer = bpy.context.view_layer.layer_collection.children.get("ArenaBase")
    mid_layer = bpy.context.view_layer.layer_collection.children.get("ArenaMid")
    fg_layer = bpy.context.view_layer.layer_collection.children.get("ArenaForeground")

    for l in (base_layer, mid_layer, fg_layer):
        if l:
            l.holdout = False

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


def make_cols(scene):
    base_col = bpy.data.collections.new("ArenaBase")
    mid_col = bpy.data.collections.new("ArenaMid")
    fg_col = bpy.data.collections.new("ArenaForeground")
    scene.collection.children.link(base_col)
    scene.collection.children.link(mid_col)
    scene.collection.children.link(fg_col)
    return base_col, mid_col, fg_col


# =========================================================================
# 1. CARNIVAL MIDWAY (`carnival`) — Real Wood PBR, Brass Goblets, Night HDRI
# =========================================================================
def build_carnival():
    clear_scene()
    reset_model_cache()
    scene = bpy.context.scene
    enable_optix_gpu(scene)
    base_col, mid_col, fg_col = make_cols(scene)
    cam_obj = setup_base_camera(scene)
    setup_hdri_world(scene, "clarens_night_02", strength=0.32, rot_z_deg=25.0, color_tint=(0.24, 0.30, 0.58))

    mat_floor = make_ph_pbr("CarnFloor", "dark_wooden_planks", scale=(0.30, 0.30, 0.30), tint=(0.45, 0.34, 0.28, 1.0), tint_fac=0.60, rough_mul=0.85, coat=0.25)
    mat_booth = make_ph_pbr("CarnBoothWood", "dark_paneled_wood", scale=(0.35, 0.35, 0.35), tint=(0.40, 0.24, 0.18, 1.0), tint_fac=0.72, rough_mul=0.85, coat=0.22)
    mat_back_dark = make_ph_pbr("CarnBackDark", "dark_wooden_planks", scale=(0.40, 0.40, 0.40), tint=(0.22, 0.14, 0.18, 1.0), tint_fac=0.82, rough_mul=1.1)
    mat_teal = make_ph_pbr("CarnTealWave", "blue_painted_planks", scale=(0.45, 0.45, 0.45), tint=(0.14, 0.56, 0.64, 1.0), tint_fac=0.72, rough_mul=0.88, coat=0.16)
    mat_red = make_ph_pbr("CarnRedWood", "brown_planks_07", scale=(0.48, 0.48, 0.48), tint=(0.64, 0.06, 0.08, 1.0), tint_fac=0.92, rough_mul=0.85, coat=0.22)
    mat_cream = make_ph_pbr("CarnCream", "hessian_230", scale=(0.8, 0.8, 0.8), tint=(0.86, 0.76, 0.58, 1.0), tint_fac=0.70, rough_mul=0.95)
    mat_brass = make_ph_pbr("CarnBrass", "metal_plate_02", scale=(0.55, 0.55, 0.55), tint=(0.94, 0.70, 0.22, 1.0), tint_fac=0.90, metallic=0.94, rough_mul=0.42, bump_strength=0.14)
    mat_bulb = make_principled("CarnBulb", (1.0, 0.90, 0.58, 1.0), emission_color=(1.0, 0.80, 0.38, 1.0), emission_strength=6.5)

    mat_sign = make_image_decal_mat("CarnMarqueeMat", "carnival_sign.png", emission_strength=0.55, roughness=0.36)
    mat_post_l = make_image_decal_mat("CarnPosterL", "carnival_poster_l.png", emission_strength=0.10, roughness=0.48)
    mat_post_r = make_image_decal_mat("CarnPosterR", "carnival_poster_r.png", emission_strength=0.10, roughness=0.48)

    # Booth interior floor + dark weathered paneling leaving upper arch open to real HDRI starry night sky
    add_box("BoothFloor", (32.0, 22.0, 0.4), (0, 2.0, -0.2), mat_floor, base_col)
    build_uv_panel(cam_obj, "BoothBackLower", 0.0, 1.0, 0.27, 0.72, 24.5, 0.5, mat_back_dark, base_col, bevel=0.02)
    build_uv_trim(cam_obj, "BoothUpperRail", 0.02, 0.98, 0.27, 0.022, 24.1, 0.35, mat_booth, base_col)
    build_uv_panel(cam_obj, "BoothWingL", -0.02, 0.22, 0.02, 0.72, 24.2, 0.45, mat_booth, base_col, bevel=0.02)
    build_uv_panel(cam_obj, "BoothWingR", 0.78, 1.02, 0.02, 0.72, 24.2, 0.45, mat_booth, base_col, bevel=0.02)

    # Distant metallic Ferris wheel silhouette illuminated against the real HDRI twilight sky
    fw_c = unproject_uv_at_cam_depth(cam_obj, 0.69, 0.20, 31.5)
    fw_r = 2.55
    add_torus("FerrisOuterRing", fw_r, 0.06, fw_c, (math.radians(90), 0, 0), mat_brass, base_col)
    add_torus("FerrisInnerRing", fw_r * 0.65, 0.04, fw_c, (math.radians(90), 0, 0), mat_brass, base_col)
    add_cyl("FerrisHub", 0.28, 0.24, fw_c, (math.radians(90), 0, 0), mat_brass, base_col, segments=16)
    for si in range(12):
        ang = si * (math.pi / 6.0)
        p_rim = fw_c + Vector((math.cos(ang) * fw_r, 0.0, math.sin(ang) * fw_r))
        add_box(f"FerrisSpoke_{si}", (0.04, 0.04, fw_r), fw_c + Vector((math.cos(ang) * fw_r * 0.5, 0, math.sin(ang) * fw_r * 0.5)),
                mat_brass, base_col, bevel=0.0, rot=(0, -ang + math.pi * 0.5, 0))
        add_sphere(f"FerrisLight_{si}", 0.08, p_rim + Vector((0, -0.08, 0)), (1, 1, 1), mat_bulb, base_col, segments=8, rings=6)

    # Marquee sign & framed fairground posters
    build_uv_panel(cam_obj, "MarqueeFrame", 0.26, 0.74, 0.095, 0.200, 23.8, 0.26, mat_booth, base_col, bevel=0.025)
    build_uv_decal(cam_obj, "MarqueeFace", 0.274, 0.726, 0.104, 0.191, 23.62, mat_sign, base_col)
    for u_col in (0.025, 0.222, 0.778, 0.975):
        build_uv_panel(cam_obj, f"BoothPost_{u_col}", u_col - 0.013, u_col + 0.013, 0.04, 0.70, 23.6, 0.30, mat_booth, base_col, bevel=0.02)
        build_uv_trim(cam_obj, f"PostBrassCap_{u_col}", u_col - 0.018, u_col + 0.018, 0.27, 0.016, 23.4, 0.36, mat_brass, base_col)

    build_uv_panel(cam_obj, "PosterFrameL", 0.062, 0.178, 0.102, 0.286, 23.8, 0.18, mat_booth, base_col, bevel=0.02)
    build_uv_decal(cam_obj, "PosterArtL", 0.072, 0.168, 0.114, 0.274, 23.66, mat_post_l, base_col)
    build_uv_panel(cam_obj, "PosterFrameR", 0.822, 0.938, 0.102, 0.286, 23.8, 0.18, mat_booth, base_col, bevel=0.02)
    build_uv_decal(cam_obj, "PosterArtR", 0.832, 0.928, 0.114, 0.274, 23.66, mat_post_r, base_col)

    # Real PolyHaven Brass Goblets prize shelves on left & right wings!
    for side_s, u_s in ((-1, 0.12), (1, 0.88)):
        build_uv_trim(cam_obj, f"PrizeShelf_{side_s}", u_s - 0.068, u_s + 0.068, 0.398, 0.018, 23.4, 0.60, mat_booth, base_col)
        p_g = unproject_uv_at_cam_depth(cam_obj, u_s, 0.390, 23.2)
        place_ph_model(f"PrizeGoblets_{side_s}", "brass_goblets", p_g, 0.85, (0, 0, 15 * side_s), base_col)

    # MID DISTRESSED TEAL PLANK WAVE WALL (exact v=0.43..0.62)
    build_uv_panel(cam_obj, "MidWaveWall", 0.03, 0.97, 0.43, 0.62, 18.8, 0.36, mat_teal, mid_col)
    build_uv_panel(cam_obj, "MidWaveLower", 0.03, 0.97, 0.57, 0.62, 18.68, 0.20, mat_booth, mid_col, bevel=0.02)
    build_uv_trim(cam_obj, "MidWaveCap", 0.025, 0.975, 0.43, 0.024, 18.8, 0.44, mat_brass, mid_col)
    build_uv_trim(cam_obj, "MidWaveBrassTrim", 0.03, 0.97, 0.568, 0.012, 18.64, 0.14, mat_brass, mid_col)
    for k in range(13):
        u = 0.065 + k * 0.0725
        p = unproject_uv_at_cam_depth(cam_obj, u, 0.50, 18.55)
        add_cyl(f"MidMedallion_{k}", 0.28, 0.14, p, (math.radians(90), 0, 0), mat_brass if k % 2 == 0 else mat_red, mid_col, segments=24)
        add_cyl(f"MidBoss_{k}", 0.09, 0.18, p + Vector((0, -0.05, 0)), (math.radians(90), 0, 0), mat_brass, mid_col, segments=16)

    # FOREGROUND MAHOGANY COUNTER (exact v=0.72..1.02) + Brass Goblet & Lantern corner props + Striped Awning
    build_uv_panel(cam_obj, "FrontCounter", -0.02, 1.02, 0.72, 1.02, 14.8, 0.46, mat_booth, fg_col)
    build_uv_trim(cam_obj, "FrontCounterTrim", -0.02, 1.02, 0.72, 0.028, 14.8, 0.56, mat_red, fg_col)
    build_uv_trim(cam_obj, "FrontCounterBrass", -0.02, 1.02, 0.738, 0.011, 14.70, 0.50, mat_brass, fg_col)
    for pi in range(6):
        u0 = 0.06 + pi * 0.155
        build_uv_panel(cam_obj, f"FrontWainscot_{pi}", u0, u0 + 0.125, 0.77, 0.96, 14.54, 0.12, mat_red if pi % 2 == 0 else mat_teal, fg_col, bevel=0.02)
        build_uv_trim(cam_obj, f"FrontBead_{pi}", u0 + 0.01, u0 + 0.115, 0.865, 0.010, 14.48, 0.10, mat_brass, fg_col)

    # Real photogrammetry props on extreme counter edges (u=0.055 and u=0.945)
    p_lprop = unproject_uv_at_cam_depth(cam_obj, 0.055, 0.708, 14.52)
    place_ph_model("FrontGobletsL", "brass_goblets", p_lprop, 0.52, (0, 0, -25), fg_col)
    p_rprop = unproject_uv_at_cam_depth(cam_obj, 0.945, 0.708, 14.52)
    place_ph_model("FrontLanternR", "Lantern_01", p_rprop, 0.62, (0, 0, 20), fg_col)
    add_point_light(scene, "CarnLanternPt", p_rprop + Vector((0, -0.15, 0.25)), 120.0, (1.0, 0.78, 0.38))

    for k in range(11):
        u0 = k / 11.0 - 0.015
        u1 = (k + 1) / 11.0 + 0.015
        um = 0.5 * (u0 + u1)
        build_uv_panel(cam_obj, f"AwningValance_{k}", u0, u1, -0.02, 0.062, 12.8, 0.25, mat_red if k % 2 == 0 else mat_cream, fg_col, bevel=0.02)
        p_bulb = unproject_uv_at_cam_depth(cam_obj, um, 0.066, 12.6)
        add_sphere(f"Bulb_{k}", 0.068, p_bulb, (1, 1, 1), mat_bulb, fg_col, segments=12, rings=8)
        if k % 3 == 1:
            add_point_light(scene, f"AwningGlow_{k}", p_bulb + Vector((0, -0.2, -0.2)), 85.0, (1.0, 0.82, 0.45))

    add_area_light(scene, "CarnKey", (0, -7.5, 9.2), (0, 3.0, 1.8), 880, 5.5, (1.0, 0.84, 0.58))
    add_area_light(scene, "CarnFill", (-6.0, -4.0, 6.0), (0, 4.0, 2.0), 260, 5.0, (0.48, 0.68, 1.0))

    configure_and_render_3layer(scene, base_col, mid_col, fg_col, "carnival_arena.blend", "arena_carnival_base.png", "arena_carnival_mid.png", "arena_carnival_fg.png")
    print("CARNIVAL_ARENA_COMPLETE")


# =========================================================================
# 2. WILD WEST SALOON (`saloon`) — Real Sunset HDRI, Oak Barrels, Oil Lanterns, Bottles
# =========================================================================
def build_saloon():
    clear_scene()
    reset_model_cache()
    scene = bpy.context.scene
    enable_optix_gpu(scene)
    base_col, mid_col, fg_col = make_cols(scene)
    cam_obj = setup_base_camera(scene)
    setup_hdri_world(scene, "aarfontein_dusk", strength=0.55, rot_z_deg=110.0, color_tint=(1.0, 0.62, 0.36))

    mat_pine = make_ph_pbr("SaloonPine", "brown_planks_07", scale=(0.35, 0.35, 0.35), tint=(0.68, 0.44, 0.24, 1.0), tint_fac=0.68, rough_mul=0.95)
    mat_oak = make_ph_pbr("SaloonOak", "dark_wooden_planks", scale=(0.32, 0.32, 0.32), tint=(0.44, 0.28, 0.16, 1.0), tint_fac=0.72, rough_mul=0.90, coat=0.10)
    mat_brick = make_ph_pbr("SaloonFacade", "brick_moss_001", scale=(0.45, 0.45, 0.45), tint=(0.66, 0.42, 0.26, 1.0), tint_fac=0.72, rough_mul=1.05)
    mat_iron = make_ph_pbr("SaloonIron", "metal_grate_rusty", scale=(0.65, 0.65, 0.65), tint=(0.32, 0.30, 0.32, 1.0), tint_fac=0.75, metallic=0.88, rough_mul=0.65)
    mat_brass = make_ph_pbr("SaloonBrass", "metal_plate_02", scale=(0.6, 0.6, 0.6), tint=(0.94, 0.72, 0.26, 1.0), tint_fac=0.86, metallic=0.92, rough_mul=0.45, bump_strength=0.14)
    mat_win = make_principled("SaloonAmberGlow", (1.0, 0.64, 0.22, 1.0), emission_color=(1.0, 0.62, 0.20, 1.0), emission_strength=2.4)

    mat_sign = make_image_decal_mat("SaloonSignMat", "saloon_sign.png", emission_strength=0.18, roughness=0.48)
    mat_wanted = make_image_decal_mat("SaloonWantedMat", "saloon_wanted.png", emission_strength=0.04, roughness=0.64)

    # Open Western dusk HDRI sky shining over rustic saloon veranda + porch deck
    add_box("PorchDeck", (32.0, 22.0, 0.4), (0, 2.0, -0.2), mat_oak, base_col)
    build_uv_panel(cam_obj, "SaloonLowerWall", 0.0, 1.0, 0.31, 0.72, 24.4, 0.5, mat_oak, base_col, bevel=0.02)
    build_uv_panel(cam_obj, "SaloonUpperFalseFront", 0.22, 0.78, 0.085, 0.32, 24.4, 0.45, mat_brick, base_col, bevel=0.02)
    build_uv_trim(cam_obj, "SaloonRoofEave", 0.20, 0.80, 0.315, 0.024, 24.0, 0.85, mat_pine, base_col)
    build_uv_trim(cam_obj, "SaloonParapetCap", 0.21, 0.79, 0.085, 0.022, 24.0, 0.65, mat_pine, base_col)

    build_uv_panel(cam_obj, "SaloonSignBoard", 0.33, 0.67, 0.102, 0.192, 23.7, 0.22, mat_oak, base_col, bevel=0.02)
    build_uv_decal(cam_obj, "SaloonSignFace", 0.34, 0.66, 0.110, 0.184, 23.56, mat_sign, base_col)

    for uw in (0.282, 0.718):
        build_uv_panel(cam_obj, f"BalcWinFrame_{uw}", uw - 0.036, uw + 0.036, 0.118, 0.278, 23.85, 0.20, mat_oak, base_col, bevel=0.02)
        build_uv_panel(cam_obj, f"BalcWinGlow_{uw}", uw - 0.028, uw + 0.028, 0.130, 0.266, 23.74, 0.12, mat_win, base_col, bevel=0)
        build_uv_trim(cam_obj, f"WinMulH_{uw}", uw - 0.030, uw + 0.030, 0.198, 0.010, 23.66, 0.14, mat_oak, base_col)
    build_uv_trim(cam_obj, "BalconyRail", 0.23, 0.77, 0.276, 0.014, 23.5, 0.2, mat_pine, base_col)

    # Swinging oak batwing doors
    add_box("DoorFrameL", (0.24, 0.35, 3.6), (-1.4, 8.2, 1.8), mat_oak, base_col)
    add_box("DoorFrameR", (0.24, 0.35, 3.6), (1.4, 8.2, 1.8), mat_oak, base_col)
    add_box("BatwingL", (1.15, 0.12, 2.0), (-0.72, 8.12, 2.2), mat_pine, base_col, rot=(0, 0, math.radians(-12)))
    add_box("BatwingR", (1.15, 0.12, 2.0), (0.72, 8.12, 2.2), mat_pine, base_col, rot=(0, 0, math.radians(12)))

    # MID SALOON BAR + SIDE POSTS (exact v=0.43..0.62, posts u=0.02..0.125 & 0.875..0.98)
    build_uv_panel(cam_obj, "MidSaloonBar", 0.12, 0.88, 0.43, 0.62, 18.8, 0.36, mat_pine, mid_col)
    for bi in range(5):
        u0 = 0.15 + bi * 0.145
        build_uv_panel(cam_obj, f"MidPanelRecess_{bi}", u0, u0 + 0.12, 0.465, 0.585, 18.62, 0.10, mat_oak, mid_col, bevel=0.02)
    build_uv_trim(cam_obj, "MidSaloonBarCap", 0.12, 0.88, 0.43, 0.024, 18.8, 0.44, mat_oak, mid_col)
    build_uv_trim(cam_obj, "MidSaloonBrassRail", 0.12, 0.88, 0.59, 0.012, 18.58, 0.14, mat_brass, mid_col)

    build_uv_panel(cam_obj, "MidPostL", 0.02, 0.125, 0.15, 0.63, 18.5, 0.42, mat_oak, mid_col)
    build_uv_panel(cam_obj, "MidPostR", 0.875, 0.98, 0.15, 0.63, 18.5, 0.42, mat_oak, mid_col)
    for u_p in (0.072, 0.928):
        build_uv_trim(cam_obj, f"PostStrapTop_{u_p}", u_p - 0.048, u_p + 0.048, 0.20, 0.014, 18.28, 0.12, mat_iron, mid_col)
        build_uv_trim(cam_obj, f"PostStrapBot_{u_p}", u_p - 0.048, u_p + 0.048, 0.55, 0.014, 18.28, 0.12, mat_iron, mid_col)
        build_uv_decal(cam_obj, f"WantedPoster_{u_p}", u_p - 0.036, u_p + 0.036, 0.26, 0.43, 18.26, mat_wanted, mid_col)

    # FOREGROUND COUNTER + REAL POLYHAVEN COOPERED WHISKEY BARRELS + REAL LANTERNS & BOTTLES (v=0.72..1.02)
    build_uv_panel(cam_obj, "FrontSaloonCounter", -0.02, 1.02, 0.72, 1.02, 14.8, 0.45, mat_oak, fg_col)
    build_uv_trim(cam_obj, "FrontSaloonTop", -0.02, 1.02, 0.72, 0.028, 14.8, 0.56, mat_pine, fg_col)
    build_uv_trim(cam_obj, "FrontSaloonBrass", -0.02, 1.02, 0.742, 0.010, 14.68, 0.18, mat_brass, fg_col)

    for idx_b, bx in enumerate((0.08, 0.29, 0.50, 0.71, 0.92)):
        bp = unproject_uv_at_cam_depth(cam_obj, bx, 0.96, 14.25)
        place_ph_model(f"WhiskeyBarrel_{idx_b}", "wine_barrel_01", bp, 1.38, (0, 0, idx_b * 47), fg_col)

    # Real glass saloon bottles on extreme right counter + real oil lantern on extreme left counter
    p_bot = unproject_uv_at_cam_depth(cam_obj, 0.945, 0.708, 14.48)
    place_ph_model("SaloonBottles", "wine_bottles_01", p_bot, 0.48, (0, 0, -20), fg_col)
    p_ll = unproject_uv_at_cam_depth(cam_obj, 0.055, 0.708, 14.48)
    place_ph_model("CounterLanternL", "Lantern_01", p_ll, 0.62, (0, 0, 18), fg_col)
    add_point_light(scene, "SaloonCounterGlow", p_ll + Vector((0, -0.18, 0.26)), 135.0, (1.0, 0.74, 0.32))

    # Top timber beam + 2 real wrought-iron hanging oil lanterns with glowing point lights
    build_uv_panel(cam_obj, "FrontTopBeam", -0.02, 1.02, -0.02, 0.055, 12.8, 0.35, mat_oak, fg_col)
    for lx in (0.09, 0.91):
        lp = unproject_uv_at_cam_depth(cam_obj, lx, 0.125, 12.75)
        place_ph_model(f"HangingLantern_{lx}", "Lantern_01", lp, 0.54, (0, 0, 10), fg_col)
        add_point_light(scene, f"SaloonLampPt_{lx}", lp + Vector((0, -0.15, 0.22)), 145.0, (1.0, 0.72, 0.30))

    add_area_light(scene, "SaloonSun", (-6.0, -7.5, 9.2), (0, 3.0, 1.8), 920, 5.0, (1.0, 0.72, 0.38))
    add_area_light(scene, "SaloonFill", (6.5, -5.0, 6.0), (0, 4.0, 2.0), 240, 5.0, (0.72, 0.56, 0.44))

    configure_and_render_3layer(scene, base_col, mid_col, fg_col, "saloon_arena.blend", "arena_saloon_base.png", "arena_saloon_mid.png", "arena_saloon_fg.png")
    print("SALOON_ARENA_COMPLETE")


# =========================================================================
# 3. TACTICAL KILLHOUSE (`tactical`) — Real Concrete, Corrugated Steel, Burlap Sandbags, Ammo Boxes, Tires
# =========================================================================
def build_tactical():
    clear_scene()
    reset_model_cache()
    scene = bpy.context.scene
    enable_optix_gpu(scene)
    base_col, mid_col, fg_col = make_cols(scene)
    cam_obj = setup_base_camera(scene)
    setup_hdri_world(scene, "aircraft_workshop_01", strength=0.30, rot_z_deg=15.0, color_tint=(0.62, 0.70, 0.85))

    mat_concrete = make_ph_pbr("TacConcrete", "castle_brick_07", scale=(0.45, 0.45, 0.45), tint=(0.30, 0.33, 0.38, 1.0), tint_fac=0.84, rough_mul=1.10, bump_strength=0.34)
    mat_floor = make_ph_pbr("TacFloor", "metal_plate_02", scale=(0.35, 0.35, 0.35), tint=(0.24, 0.27, 0.32, 1.0), tint_fac=0.80, rough_mul=0.92, coat=0.14, bump_strength=0.22)
    mat_rubber = make_ph_pbr("TacRubber", "metal_plate_02", scale=(0.80, 0.80, 0.80), tint=(0.12, 0.14, 0.17, 1.0), tint_fac=0.92, rough_mul=1.18, bump_strength=0.28)
    mat_ply = make_ph_pbr("TacPlywood", "brown_planks_07", scale=(0.45, 0.45, 0.45), tint=(0.64, 0.56, 0.42, 1.0), tint_fac=0.58, rough_mul=1.08)
    mat_corrugated = make_ph_pbr("TacCorrugated", "corrugated_iron_02", scale=(0.55, 0.55, 0.55), tint=(0.42, 0.48, 0.54, 1.0), tint_fac=0.52, metallic=0.84, rough_mul=0.72)
    mat_steel = make_ph_pbr("TacSteel", "metal_plate_02", scale=(0.50, 0.50, 0.50), tint=(0.46, 0.50, 0.56, 1.0), tint_fac=0.55, metallic=0.88, rough_mul=0.64)
    mat_burlap = make_ph_pbr("TacBurlap", "hessian_230", scale=(1.4, 1.4, 1.4), tint=(0.64, 0.56, 0.40, 1.0), tint_fac=0.62, rough_mul=1.15, bump_strength=0.48)
    mat_amber = make_principled("TacAmber", (1.0, 0.58, 0.10, 1.0), emission_color=(1.0, 0.58, 0.10, 1.0), emission_strength=4.8)
    mat_tube = make_principled("TacFluor", (0.86, 0.94, 1.0, 1.0), emission_color=(0.86, 0.94, 1.0, 1.0), emission_strength=4.0)
    mat_white = make_principled("TacStripe", (0.76, 0.80, 0.86, 1.0), roughness=0.45)

    mat_bay = make_image_decal_mat("TacBayMat", "tactical_bay.png", emission_strength=0.25, roughness=0.42)
    mat_haz = make_image_decal_mat("TacHazMat", "tactical_hazard.png", emission_strength=0.05, roughness=0.52)

    add_box("TacFloor", (32.0, 22.0, 0.4), (0, 2.0, -0.2), mat_floor, base_col)
    add_box("TacBackstop", (34.0, 0.6, 14.0), (0, 8.6, 5.2), mat_concrete, base_col)
    build_uv_panel(cam_obj, "TacRubberTrap", 0.0, 1.0, 0.21, 0.72, 24.1, 0.25, mat_rubber, base_col, bevel=0)

    for rx in (-6.8, -2.3, 2.3, 6.8):
        add_box(f"LaneStripe_{rx}", (0.12, 14.0, 0.02), (rx, 1.0, 0.01), mat_white, base_col)
        add_box(f"BackBaffle_{rx}", (0.38, 0.55, 4.4), (rx, 8.05, 2.2), mat_steel, base_col)
    for ri in range(-12, 13):
        add_box(f"AcousticRib_{ri}", (0.14, 0.12, 3.8), (ri * 1.1, 7.96, 1.9), mat_steel if ri % 4 == 0 else mat_rubber, base_col, bevel=0.01)

    build_uv_panel(cam_obj, "BackUpperSoffit", 0.0, 1.0, -0.02, 0.08, 24.2, 0.4, mat_steel, base_col, bevel=0.02)
    build_uv_trim(cam_obj, "BackFluoroL", 0.08, 0.26, 0.088, 0.022, 23.6, 0.35, mat_tube, base_col)
    build_uv_trim(cam_obj, "BackFluoroR", 0.74, 0.92, 0.088, 0.022, 23.6, 0.35, mat_tube, base_col)

    build_uv_panel(cam_obj, "BayBannerBack", 0.29, 0.71, 0.075, 0.172, 22.8, 0.22, mat_steel, base_col, bevel=0.02)
    build_uv_decal(cam_obj, "BayBannerFace", 0.30, 0.70, 0.082, 0.165, 22.64, mat_bay, base_col)
    build_uv_decal(cam_obj, "BackHazardBand", 0.0, 1.0, 0.195, 0.218, 23.90, mat_haz, base_col, u_rep=9.0, v_rep=1.0)

    # Real military crates & CQB tires tucked at back outer bays
    p_cr_l = unproject_uv_at_cam_depth(cam_obj, 0.08, 0.43, 22.4)
    place_ph_model("BackCrateL", "old_military_crate", p_cr_l, 0.95, (0, 0, 12), base_col)
    p_ty_r = unproject_uv_at_cam_depth(cam_obj, 0.92, 0.43, 22.4)
    place_ph_model("BackTyreR", "old_tyre", p_ty_r, 0.95, (0, 0, -20), base_col)

    # MID BREACH WALL & CORRUGATED ARMOR DOORS (exact v=0.44..0.62, doors u=0.20..0.30 & 0.70..0.80)
    build_uv_panel(cam_obj, "MidLowWall", 0.04, 0.96, 0.44, 0.62, 18.8, 0.35, mat_ply, mid_col)
    build_uv_trim(cam_obj, "MidSteelLip", 0.04, 0.96, 0.44, 0.022, 18.8, 0.44, mat_steel, mid_col)
    build_uv_decal(cam_obj, "MidHazTrim", 0.045, 0.955, 0.585, 0.615, 18.58, mat_haz, mid_col, u_rep=6.0, v_rep=1.0)
    for u_s in (0.10, 0.38, 0.50, 0.62, 0.90):
        build_uv_panel(cam_obj, f"MidStud_{u_s}", u_s - 0.008, u_s + 0.008, 0.45, 0.585, 18.60, 0.12, mat_steel, mid_col, bevel=0.01)

    for tag, u_c in (("L", 0.25), ("R", 0.75)):
        build_uv_panel(cam_obj, f"BreachPanel{tag}", u_c - 0.05, u_c + 0.05, 0.16, 0.62, 18.5, 0.40, mat_corrugated, mid_col)
        build_uv_panel(cam_obj, f"BreachPlate{tag}", u_c - 0.038, u_c + 0.038, 0.27, 0.52, 18.28, 0.10, mat_steel, mid_col, bevel=0.02)
        build_uv_trim(cam_obj, f"BreachSlit{tag}", u_c - 0.035, u_c + 0.035, 0.22, 0.022, 18.25, 0.08, mat_amber, mid_col)
        for v_h in (0.20, 0.40, 0.56):
            build_uv_trim(cam_obj, f"DoorHinge_{tag}_{v_h}", u_c - 0.05, u_c - 0.038, v_h, 0.016, 18.24, 0.08, mat_amber, mid_col)

    # FOREGROUND CONCRETE BARRIER + REAL SCULPTED BURLAP SANDBAGS (`cement_bag` + `hessian_230`) + REAL AMMO BOXES!
    build_uv_panel(cam_obj, "FrontBarricadeBase", -0.02, 1.02, 0.75, 1.02, 14.8, 0.50, mat_concrete, fg_col)
    build_uv_decal(cam_obj, "FrontHazard", 0.0, 1.0, 0.805, 0.840, 14.52, mat_haz, fg_col, u_rep=7.0, v_rep=1.0)
    for row_i, v_row in enumerate((0.775, 0.742)):
        count = 11
        for bi in range(count):
            u = (bi + 0.45 * (row_i % 2)) / (count - 1)
            p = unproject_uv_at_cam_depth(cam_obj, max(0.02, min(0.98, u)), v_row, 14.56 - row_i * 0.06)
            place_ph_model(
                f"Sandbag_{row_i}_{bi}",
                "cement_bag",
                p,
                0.34,
                (0.0, (bi % 3 - 1) * 2.5, 90.0 + (bi % 2) * 8.0),
                fg_col,
                override_mat=mat_burlap,
                scale_mult=(1.15, 1.35, 0.92),
            )

    for u_a, tag_a, rz in ((0.055, "L", 18), (0.945, "R", -22)):
        p_a = unproject_uv_at_cam_depth(cam_obj, u_a, 0.722, 14.42)
        place_ph_model(f"AmmoBox_{tag_a}", "ammo_box", p_a, 0.48, (0, 0, rz), fg_col)

    build_uv_panel(cam_obj, "FrontTopGantry", -0.02, 1.02, -0.02, 0.050, 12.8, 0.35, mat_steel, fg_col)
    for bx in (0.12, 0.88):
        p_b = unproject_uv_at_cam_depth(cam_obj, bx, 0.060, 12.6)
        add_cyl(f"RangeBeacon_{bx}", 0.11, 0.14, p_b, (0, 0, 0), mat_amber, fg_col, segments=16)
        add_point_light(scene, f"BeaconPt_{bx}", p_b + Vector((0, -0.15, -0.15)), 95.0, (1.0, 0.56, 0.12))

    add_area_light(scene, "TacKeyL", (-4.5, -5.0, 9.2), (-2.0, 2.5, 1.8), 720, 4.8, (0.86, 0.93, 1.0))
    add_area_light(scene, "TacKeyR", (4.5, -5.0, 9.2), (2.0, 2.5, 1.8), 720, 4.8, (1.0, 0.88, 0.76))

    configure_and_render_3layer(scene, base_col, mid_col, fg_col, "tactical_arena.blend", "arena_tactical_base.png", "arena_tactical_mid.png", "arena_tactical_fg.png")
    print("TACTICAL_ARENA_COMPLETE")


# =========================================================================
# 4. HAUNTED MANSION (`haunted`) — Real Castle Stone & Moss PBR, Gnarled Trees, Brass Candelabras, Night HDRI
# =========================================================================
def build_haunted():
    clear_scene()
    reset_model_cache()
    scene = bpy.context.scene
    enable_optix_gpu(scene)
    base_col, mid_col, fg_col = make_cols(scene)
    cam_obj = setup_base_camera(scene)
    setup_hdri_world(scene, "courtyard_night", strength=0.22, rot_z_deg=60.0, color_tint=(0.14, 0.24, 0.62))

    mat_stone = make_ph_pbr("HauntCastleStone", "castle_brick_07", scale=(0.40, 0.40, 0.40), tint=(0.30, 0.34, 0.46, 1.0), tint_fac=0.82, rough_mul=1.05, bump_strength=0.48)
    mat_moss = make_ph_pbr("HauntMossBrick", "brick_moss_001", scale=(0.42, 0.42, 0.42), tint=(0.28, 0.36, 0.42, 1.0), tint_fac=0.75, rough_mul=1.08, bump_strength=0.50)
    mat_dark_stone = make_ph_pbr("HauntDarkStone", "castle_brick_07", scale=(0.45, 0.45, 0.45), tint=(0.18, 0.22, 0.32, 1.0), tint_fac=0.88, rough_mul=1.05, bump_strength=0.45)
    mat_iron = make_ph_pbr("HauntIron", "metal_grate_rusty", scale=(0.7, 0.7, 0.7), tint=(0.14, 0.16, 0.22, 1.0), tint_fac=0.88, metallic=0.88, rough_mul=0.60)
    mat_moon = make_principled("HauntMoon", (0.82, 0.88, 1.0, 1.0), roughness=0.92, emission_color=(0.68, 0.78, 1.0, 1.0), emission_strength=1.45)
    mat_violet = make_principled("HauntWinGlow", (0.48, 0.24, 0.82, 1.0), emission_color=(0.54, 0.26, 0.88, 1.0), emission_strength=2.6)

    # Real HDRI moonlit night sky + textured cratered Full Moon shining over Gothic courtyard
    add_box("CourtyardFloor", (32.0, 22.0, 0.4), (0, 2.0, -0.2), mat_dark_stone, base_col)
    p_moon = unproject_uv_at_cam_depth(cam_obj, 0.50, 0.16, 33.5)
    add_sphere("FullMoon", 1.95, p_moon, (1.0, 0.35, 1.0), mat_moon, base_col, segments=32, rings=20)

    # Lower mossy stone courtyard wall & twin Gothic manor wings with stained-glass windows
    build_uv_panel(cam_obj, "ManorCurtainWall", 0.0, 1.0, 0.30, 0.72, 24.4, 0.5, mat_dark_stone, base_col, bevel=0.02)
    for wing_tag, u0, u1, uw in (("L", 0.04, 0.27, 0.16), ("R", 0.73, 0.96, 0.84)):
        build_uv_panel(cam_obj, f"ManorWing_{wing_tag}", u0, u1, 0.09, 0.44, 24.0, 0.65, mat_stone, base_col, bevel=0.03)
        p_spire = unproject_uv_at_cam_depth(cam_obj, uw, 0.05, 24.0)
        add_cone(f"ManorSpire_{wing_tag}", 2.3, 0.0, 1.9, p_spire, (0, 0, math.radians(45)), mat_dark_stone, base_col, segments=4)
        build_uv_panel(cam_obj, f"GothicWin_{wing_tag}", uw - 0.032, uw + 0.032, 0.145, 0.285, 23.62, 0.16, mat_iron, base_col, bevel=0.02)
        build_uv_panel(cam_obj, f"GothicGlow_{wing_tag}", uw - 0.024, uw + 0.024, 0.155, 0.275, 23.52, 0.10, mat_violet, base_col, bevel=0)

    # REAL PolyHaven photogrammetry gnarled dead tree trunks stood upright flanking the moon!
    p_tree_l = unproject_uv_at_cam_depth(cam_obj, 0.28, 0.34, 23.2)
    place_ph_model("DeadTreeL", "dead_tree_trunk_02", p_tree_l, 0.62, (0, 82, 18), base_col)
    p_tree_r = unproject_uv_at_cam_depth(cam_obj, 0.72, 0.34, 23.2)
    place_ph_model("DeadTreeR", "dead_tree_trunk_02", p_tree_r, 0.62, (0, -82, -162), base_col)

    # Weathered mossy headstones
    for ui, tilt in ((0.37, -7), (0.45, 4), (0.55, -4), (0.63, 7)):
        pt = unproject_uv_at_cam_depth(cam_obj, ui, 0.282, 23.4)
        add_box(f"Tombstone_{ui}", (0.62, 0.18, 0.92), pt, mat_moss, base_col, bevel=0.05, rot=(0, math.radians(tilt), 0))

    # MID MOSSY CASTLE STONE PARAPET + GOTHIC PILLARS (exact v=0.44..0.62, pillars u=0.02..0.125 & 0.875..0.98)
    build_uv_panel(cam_obj, "MidStoneWall", 0.03, 0.97, 0.44, 0.62, 18.8, 0.36, mat_moss, mid_col)
    build_uv_trim(cam_obj, "MidStoneCoping", 0.025, 0.975, 0.44, 0.024, 18.8, 0.46, mat_dark_stone, mid_col)

    build_uv_panel(cam_obj, "GatePillarL", 0.02, 0.125, 0.14, 0.63, 18.5, 0.45, mat_stone, mid_col)
    build_uv_panel(cam_obj, "GatePillarR", 0.875, 0.98, 0.14, 0.63, 18.5, 0.45, mat_stone, mid_col)
    for u_p in (0.072, 0.928):
        build_uv_trim(cam_obj, f"PillarCap_{u_p}", u_p - 0.058, u_p + 0.058, 0.14, 0.026, 18.35, 0.52, mat_dark_stone, mid_col)
        p_fin = unproject_uv_at_cam_depth(cam_obj, u_p, 0.105, 18.35)
        add_cone(f"PillarFinial_{u_p}", 0.35, 0.0, 0.72, p_fin, (0, 0, 0), mat_dark_stone, mid_col, segments=4)
        p_gl = unproject_uv_at_cam_depth(cam_obj, u_p, 0.285, 18.12)
        place_ph_model(f"PillarLantern_{u_p}", "Lantern_01", p_gl, 0.68, (0, 0, 0), mid_col)
        add_point_light(scene, f"PillarEctoPt_{u_p}", p_gl + Vector((0, -0.18, 0.25)), 165.0, (0.36, 0.98, 0.54))

    # FOREGROUND STONE BALUSTRADE + WROUGHT IRON SPIKES + REAL BRASS CANDELABRAS & LANTERNS (v=0.72..1.02)
    build_uv_panel(cam_obj, "FrontPlinth", -0.02, 1.02, 0.72, 1.02, 14.8, 0.45, mat_stone, fg_col)
    build_uv_trim(cam_obj, "FrontIronRail", -0.02, 1.02, 0.72, 0.024, 14.8, 0.52, mat_iron, fg_col)
    for ix in range(15):
        u = 0.03 + ix * 0.067
        p = unproject_uv_at_cam_depth(cam_obj, u, 0.718, 14.58)
        add_cone(f"Spike_{ix}", 0.065, 0.0, 0.28, p, (0, 0, 0), mat_iron, fg_col, segments=6)

    for lx, cx, tag in ((0.072, 0.032, "L"), (0.928, 0.968, "R")):
        lp = unproject_uv_at_cam_depth(cam_obj, lx, 0.712, 14.48)
        place_ph_model(f"FrontLantern_{tag}", "Lantern_01", lp, 0.58, (0, 0, 12), fg_col)
        add_point_light(scene, f"EctoFrontPt_{tag}", lp + Vector((0, -0.16, 0.24)), 145.0, (0.38, 0.98, 0.56))
        cp = unproject_uv_at_cam_depth(cam_obj, cx, 0.712, 14.48)
        place_ph_model(f"BrassCandles_{tag}", "brass_candleholders", cp, 0.54, (0, 0, -15), fg_col)
        add_point_light(scene, f"CandlePt_{tag}", cp + Vector((0, -0.14, 0.42)), 75.0, (1.0, 0.72, 0.28))

    build_uv_panel(cam_obj, "FrontGothicArch", -0.02, 1.02, -0.02, 0.052, 12.8, 0.35, mat_iron, fg_col)

    add_area_light(scene, "HauntMoonL", (-4.0, -6.0, 10.0), (0, 3.0, 2.0), 620, 5.5, (0.46, 0.64, 1.0))
    add_area_light(scene, "HauntGlowR", (5.5, -4.0, 5.5), (0, 4.0, 2.0), 310, 4.5, (0.36, 0.92, 0.62))

    configure_and_render_3layer(scene, base_col, mid_col, fg_col, "haunted_arena.blend", "arena_haunted_base.png", "arena_haunted_mid.png", "arena_haunted_fg.png")
    print("HAUNTED_ARENA_COMPLETE")


# =========================================================================
# 5. PIRATE COVE (`pirate`) — Real Moonlit Lagoon HDRI, Naval Cannons, Sea Rocks, Treasure Chest, Barrels
# =========================================================================
def build_pirate():
    clear_scene()
    reset_model_cache()
    scene = bpy.context.scene
    enable_optix_gpu(scene)
    base_col, mid_col, fg_col = make_cols(scene)
    cam_obj = setup_base_camera(scene)
    setup_hdri_world(scene, "blue_lagoon_night", strength=0.34, rot_z_deg=35.0, color_tint=(0.24, 0.42, 0.76))

    mat_timber = make_ph_pbr("PirateTimber", "brown_planks_07", scale=(0.34, 0.34, 0.34), tint=(0.48, 0.30, 0.18, 1.0), tint_fac=0.72, rough_mul=0.95)
    mat_plank = make_ph_pbr("PiratePlank", "dark_wooden_planks", scale=(0.30, 0.30, 0.30), tint=(0.38, 0.26, 0.18, 1.0), tint_fac=0.72, rough_mul=0.92)
    mat_rock = make_ph_pbr("PirateBasalt", "castle_brick_07", scale=(0.24, 0.24, 0.24), tint=(0.14, 0.18, 0.24, 1.0), tint_fac=0.88, rough_mul=1.15, bump_strength=0.60)
    mat_brass = make_ph_pbr("PirateBrass", "metal_plate_02", scale=(0.6, 0.6, 0.6), tint=(0.94, 0.70, 0.22, 1.0), tint_fac=0.90, metallic=0.92, rough_mul=0.45, bump_strength=0.14)
    mat_sea = make_water_mat("PirateSea", (0.010, 0.055, 0.12, 1.0), bump=0.28)
    mat_sail = make_ph_pbr("PirateSailCloth", "hessian_230", scale=(0.8, 0.8, 0.8), tint=(0.84, 0.76, 0.62, 1.0), tint_fac=0.62, rough_mul=1.15)
    mat_rope = make_ph_pbr("PirateRope", "hessian_230", scale=(1.5, 1.5, 1.5), tint=(0.68, 0.50, 0.28, 1.0), tint_fac=0.68, rough_mul=1.15)
    mat_torch = make_principled("PirateTorch", (1.0, 0.68, 0.22, 1.0), emission_color=(1.0, 0.64, 0.18, 1.0), emission_strength=4.8)
    mat_gold = make_ph_pbr("PirateGold", "metal_plate_02", scale=(0.8, 0.8, 0.8), tint=(1.0, 0.82, 0.24, 1.0), tint_fac=0.92, metallic=0.96, rough_mul=0.30, bump_strength=0.10)
    mat_jolly = make_image_decal_mat("PirateFlagMat", "pirate_flag.png", emission_strength=0.05, roughness=0.72)

    # Deck + glossy moonlit Caribbean ocean lagoon catching real Blue Lagoon Night HDRI reflections!
    add_box("GalleonDeck", (32.0, 14.0, 0.4), (0, -2.0, -0.2), mat_plank, base_col)
    add_box("LagoonWater", (48.0, 22.0, 0.2), (0, 14.0, -0.35), mat_sea, base_col, bevel=0)

    # Distant dark basalt sea cliffs flanking the moonlit cove (strictly behind the lagoon!)
    for side_s, u_r in ((-1, 0.09), (1, 0.91)):
        p_rk = unproject_uv_at_cam_depth(cam_obj, u_r, 0.36, 32.5)
        add_cone(f"SeaStackMain_{side_s}", 3.6, 0.8, 6.2, p_rk, (0, 0, math.radians(18 * side_s)), mat_rock, base_col, segments=9)
        add_cone(f"SeaStackSub_{side_s}", 2.6, 0.5, 4.0, p_rk + Vector((-1.9 * side_s, 0.8, -0.8)), (0, 0, math.radians(-24 * side_s)), mat_rock, base_col, segments=8)

    # Anchored dark-oak Pirate Galleon stern + glowing amber cabin windows + canvas Jolly Roger sails
    build_uv_panel(cam_obj, "AnchoredHull", 0.20, 0.80, 0.33, 0.46, 26.5, 1.4, mat_plank, base_col, bevel=0.10)
    for u_w in (0.30, 0.40, 0.50, 0.60, 0.70):
        build_uv_panel(cam_obj, f"SternWin_{u_w}", u_w - 0.016, u_w + 0.016, 0.355, 0.395, 25.7, 0.12, mat_torch, base_col, bevel=0)
    for u_m in (0.29, 0.71):
        p_mast = unproject_uv_at_cam_depth(cam_obj, u_m, 0.22, 26.2)
        add_cyl(f"Mast_{u_m}", 0.15, 5.4, p_mast, (0, 0, 0), mat_timber, base_col)
        build_uv_panel(cam_obj, f"Yard_{u_m}", u_m - 0.085, u_m + 0.085, 0.115, 0.128, 25.9, 0.14, mat_timber, base_col, bevel=0.01)
        build_uv_panel(cam_obj, f"Sail_{u_m}", u_m - 0.075, u_m + 0.075, 0.128, 0.275, 25.95, 0.08, mat_sail, base_col, bevel=0.02)
        build_uv_decal(cam_obj, f"JollyRoger_{u_m}", u_m - 0.048, u_m + 0.048, 0.140, 0.262, 25.85, mat_jolly, base_col)

    # MID GALLEON BULWARK + REAL POLYHAVEN NAVAL CANNONS (`cannon_01`) + MAST POSTS (exact v=0.43..0.62)
    build_uv_panel(cam_obj, "MidShipBulwark", 0.03, 0.97, 0.43, 0.62, 18.8, 0.38, mat_timber, mid_col)
    build_uv_trim(cam_obj, "MidGunwale", 0.025, 0.975, 0.43, 0.026, 18.8, 0.45, mat_brass, mid_col)
    for ci, cu in enumerate((0.25, 0.42, 0.58, 0.75)):
        p_can = unproject_uv_at_cam_depth(cam_obj, cu, 0.58, 18.32)
        place_ph_model(f"NavalCannon_{ci}", "cannon_01", p_can, 0.85, (0, 0, 0), mid_col)

    build_uv_panel(cam_obj, "MidMastPostL", 0.02, 0.125, 0.15, 0.63, 18.5, 0.42, mat_plank, mid_col)
    build_uv_panel(cam_obj, "MidMastPostR", 0.875, 0.98, 0.15, 0.63, 18.5, 0.42, mat_plank, mid_col)
    for u_p in (0.072, 0.928):
        for vr in (0.24, 0.38, 0.52):
            build_uv_trim(cam_obj, f"RopeLash_{u_p}_{vr}", u_p - 0.048, u_p + 0.048, vr, 0.016, 18.24, 0.12, mat_rope, mid_col)
        p_sl = unproject_uv_at_cam_depth(cam_obj, u_p, 0.30, 18.14)
        place_ph_model(f"ShipLantern_{u_p}", "Lantern_01", p_sl, 0.64, (0, 0, 0), mid_col)
        add_point_light(scene, f"ShipLampPt_{u_p}", p_sl + Vector((0, -0.18, 0.25)), 155.0, (1.0, 0.68, 0.26))

    # FOREGROUND FORT PARAPET + REAL RUM BARRELS + REAL TREASURE CHEST + OIL LANTERNS (v=0.72..1.02)
    build_uv_panel(cam_obj, "FrontFortWall", -0.02, 1.02, 0.72, 1.02, 14.8, 0.46, mat_plank, fg_col)
    build_uv_trim(cam_obj, "FrontFortCap", -0.02, 1.02, 0.72, 0.028, 14.8, 0.54, mat_timber, fg_col)
    for bi, bx in enumerate((0.14, 0.36, 0.64, 0.86)):
        bp = unproject_uv_at_cam_depth(cam_obj, bx, 0.96, 14.25)
        place_ph_model(f"RumBarrel_{bi}", "wine_barrel_01", bp, 1.38, (0, 0, bi * 62), fg_col)

    # Real Pirate Treasure Chest + glinting gold pile on outer left, oil lanterns on outer flanks
    p_chest = unproject_uv_at_cam_depth(cam_obj, 0.052, 0.712, 14.48)
    place_ph_model("PirateTreasureChest", "treasure_chest", p_chest, 0.56, (0, 0, 22), fg_col)
    add_sphere("GoldGlint", 0.11, p_chest + Vector((0, -0.06, 0.34)), (1.5, 0.8, 0.6), mat_gold, fg_col, segments=10, rings=6)

    for tx, rz in ((0.095, 10), (0.925, -18)):
        tp = unproject_uv_at_cam_depth(cam_obj, tx, 0.712, 14.42)
        place_ph_model(f"DeckLantern_{tx}", "Lantern_01", tp, 0.58, (0, 0, rz), fg_col)
        add_point_light(scene, f"DeckFirePt_{tx}", tp + Vector((0, -0.18, 0.26)), 165.0, (1.0, 0.66, 0.24))

    build_uv_panel(cam_obj, "FrontYardarm", -0.02, 1.02, -0.02, 0.052, 12.8, 0.35, mat_plank, fg_col)

    add_area_light(scene, "PirateMoon", (4.0, -6.5, 9.5), (0, 3.0, 2.0), 620, 5.5, (0.48, 0.74, 1.0))
    add_area_light(scene, "PirateTorchL", (-6.0, -4.0, 5.2), (0, 4.0, 2.0), 480, 4.5, (1.0, 0.64, 0.26))

    configure_and_render_3layer(scene, base_col, mid_col, fg_col, "pirate_arena.blend", "arena_pirate_base.png", "arena_pirate_mid.png", "arena_pirate_fg.png")
    print("PIRATE_ARENA_COMPLETE")


# =========================================================================
# 6. SPACE HOLO-DECK (`holodeck`) — Moon Lab HDRI, Brushed Titanium & Gunmetal PBR, Orbital Viewport
# =========================================================================
def build_holodeck():
    clear_scene()
    reset_model_cache()
    scene = bpy.context.scene
    enable_optix_gpu(scene)
    base_col, mid_col, fg_col = make_cols(scene)
    cam_obj = setup_base_camera(scene)
    setup_hdri_world(scene, "moon_lab", strength=0.24, rot_z_deg=45.0, color_tint=(0.24, 0.38, 0.68))

    mat_hull = make_ph_pbr("HoloHull", "blue_metal_plate", scale=(0.45, 0.45, 0.45), tint=(0.18, 0.24, 0.38, 1.0), tint_fac=0.80, metallic=0.84, rough_mul=0.58, coat=0.35, bump_strength=0.20)
    mat_dark = make_ph_pbr("HoloDarkFloor", "metal_plate_02", scale=(0.35, 0.35, 0.35), tint=(0.12, 0.16, 0.26, 1.0), tint_fac=0.84, metallic=0.82, rough_mul=0.38, coat=0.50, bump_strength=0.14)
    mat_titan = make_ph_pbr("HoloTitanium", "metal_plate_02", scale=(0.55, 0.55, 0.55), tint=(0.56, 0.62, 0.74, 1.0), tint_fac=0.45, metallic=0.94, rough_mul=0.46, bump_strength=0.16)
    mat_grate = make_ph_pbr("HoloGrate", "metal_grate_rusty", scale=(0.9, 0.9, 0.9), tint=(0.14, 0.20, 0.34, 1.0), tint_fac=0.95, metallic=0.92, rough_mul=0.52, bump_strength=0.32)
    mat_cyan = make_principled("HoloCyan", (0.06, 0.88, 1.0, 1.0), emission_color=(0.06, 0.88, 1.0, 1.0), emission_strength=3.4)
    mat_magenta = make_principled("HoloMagenta", (0.94, 0.24, 0.88, 1.0), emission_color=(0.94, 0.24, 0.88, 1.0), emission_strength=3.0)
    mat_space = make_principled("HoloSpaceSky", (0.005, 0.009, 0.025, 1.0), roughness=0.90)
    mat_star = make_principled("HoloStar", (0.88, 0.96, 1.0, 1.0), emission_color=(0.88, 0.96, 1.0, 1.0), emission_strength=3.4)
    mat_planet = make_principled("HoloPlanet", (0.10, 0.36, 0.72, 1.0), roughness=0.72, emission_color=(0.05, 0.20, 0.45, 1.0), emission_strength=0.35)

    mat_hud_back = make_image_decal_mat("HoloHudBack", "holo_hud_back.png", emission_strength=0.95, roughness=0.72)
    mat_console = make_image_decal_mat("HoloConsoleScreen", "holo_console.png", emission_strength=1.05, roughness=0.82)

    add_box("HoloFloor", (32.0, 22.0, 0.4), (0, 2.0, -0.2), mat_dark, base_col)
    build_uv_panel(cam_obj, "SpaceBackdrop", -0.05, 1.05, -0.05, 0.45, 36.0, 0.4, mat_space, base_col, bevel=0)
    rng = random.Random(77)
    for i in range(56):
        p = unproject_uv_at_cam_depth(cam_obj, rng.uniform(0.03, 0.97), rng.uniform(0.05, 0.34), 35.0)
        add_sphere(f"Star_{i}", rng.uniform(0.020, 0.048), p, (1, 0.4, 1), mat_star, base_col, segments=8, rings=6)

    p_orb = unproject_uv_at_cam_depth(cam_obj, 0.25, 0.25, 31.8)
    add_torus("OrbitalStationRing", 1.15, 0.10, p_orb, (math.radians(66), math.radians(-14), 0), mat_titan, base_col)
    add_sphere("OrbitalCore", 0.28, p_orb, (1, 1, 1), mat_cyan, base_col, segments=14, rings=10)
    p_pl = unproject_uv_at_cam_depth(cam_obj, 0.75, 0.25, 32.8)
    add_sphere("DistantPlanet", 1.45, p_pl, (1, 0.4, 1), mat_planet, base_col, segments=32, rings=20)

    build_uv_panel(cam_obj, "HoloLowerHull", 0.0, 1.0, 0.33, 0.72, 24.4, 0.5, mat_hull, base_col, bevel=0.02)
    build_uv_panel(cam_obj, "HoloSideWallL", -0.02, 0.12, 0.0, 0.45, 24.2, 0.5, mat_hull, base_col, bevel=0.02)
    build_uv_panel(cam_obj, "HoloSideWallR", 0.88, 1.02, 0.0, 0.45, 24.2, 0.5, mat_hull, base_col, bevel=0.02)
    build_uv_panel(cam_obj, "HoloUpperBeam", 0.0, 1.0, 0.0, 0.175, 24.1, 0.4, mat_hull, base_col, bevel=0.02)
    build_uv_trim(cam_obj, "ViewportTopTrim", 0.11, 0.89, 0.175, 0.014, 23.75, 0.2, mat_titan, base_col)
    build_uv_trim(cam_obj, "ViewportBotTrim", 0.11, 0.89, 0.33, 0.014, 23.75, 0.2, mat_cyan, base_col)

    for rx in (-8.5, -5.8, 5.8, 8.5):
        add_box(f"BulkRib_{rx}", (0.48, 0.6, 2.8), (rx, 8.2, 1.2), mat_titan, base_col, bevel=0.04)
        add_box(f"BulkRibAccent_{rx}", (0.07, 0.10, 2.4), (rx, 7.86, 1.2), mat_cyan, base_col, bevel=0)

    build_uv_panel(cam_obj, "HoloSignFrame", 0.29, 0.71, 0.070, 0.164, 23.75, 0.20, mat_titan, base_col, bevel=0.02)
    build_uv_decal(cam_obj, "HoloSignScreen", 0.30, 0.70, 0.076, 0.158, 23.60, mat_hud_back, base_col)

    # MID SEGMENTED ARMOR BARRIER (exact v=0.42..0.60)
    build_uv_panel(cam_obj, "MidHoloBarrier", 0.03, 0.97, 0.42, 0.60, 18.8, 0.34, mat_grate, mid_col)
    build_uv_trim(cam_obj, "MidHoloEmitter", 0.03, 0.97, 0.42, 0.020, 18.8, 0.42, mat_cyan, mid_col)
    build_uv_trim(cam_obj, "MidHoloBaseTrim", 0.03, 0.97, 0.59, 0.014, 18.6, 0.38, mat_titan, mid_col)
    for mi in range(5):
        uc = 0.14 + mi * 0.18
        build_uv_panel(cam_obj, f"MidArmorPod_{mi}", uc - 0.065, uc + 0.065, 0.455, 0.565, 18.60, 0.14, mat_titan, mid_col, bevel=0.025)
        build_uv_trim(cam_obj, f"MidPodCore_{mi}", uc - 0.025, uc + 0.025, 0.51, 0.018, 18.50, 0.10, mat_magenta if mi == 2 else mat_cyan, mid_col)

    # FOREGROUND TACTICAL CONSOLE & OVERHEAD SENSOR FRAME (exact v=0.71..1.02)
    build_uv_panel(cam_obj, "FrontConsole", -0.02, 1.02, 0.71, 1.02, 14.8, 0.44, mat_hull, fg_col)
    build_uv_trim(cam_obj, "FrontConsoleGlow", -0.02, 1.02, 0.71, 0.022, 14.8, 0.52, mat_magenta, fg_col)
    build_uv_trim(cam_obj, "FrontConsoleTitan", -0.02, 1.02, 0.735, 0.016, 14.68, 0.46, mat_titan, fg_col)
    for cu in (0.24, 0.76):
        build_uv_panel(cam_obj, f"ConsoleScreenBezel_{cu}", cu - 0.105, cu + 0.105, 0.78, 0.95, 14.54, 0.10, mat_titan, fg_col, bevel=0.02)
        build_uv_decal(cam_obj, f"ConsoleScreen_{cu}", cu - 0.095, cu + 0.095, 0.79, 0.94, 14.48, mat_console, fg_col)

    for eu, etag in ((0.045, "L"), (0.955, "R")):
        ep = unproject_uv_at_cam_depth(cam_obj, eu, 0.692, 14.52)
        add_cyl(f"EmitterPod_{etag}", 0.18, 0.28, ep, (0, 0, 0), mat_titan, fg_col, segments=16)
        add_sphere(f"EmitterLens_{etag}", 0.11, ep + Vector((0, 0, 0.15)), (1, 1, 0.7), mat_cyan, fg_col, segments=14, rings=10)
        add_point_light(scene, f"EmitterPt_{etag}", ep + Vector((0, -0.15, 0.25)), 85.0, (0.08, 0.88, 1.0))

    build_uv_panel(cam_obj, "FrontTopFrame", -0.02, 1.02, -0.02, 0.048, 12.8, 0.34, mat_titan, fg_col)
    build_uv_trim(cam_obj, "FrontTopGlow", -0.02, 1.02, 0.048, 0.012, 12.8, 0.38, mat_cyan, fg_col)

    add_area_light(scene, "HoloKeyL", (-5.5, -5.5, 9.2), (-2, 3.0, 2.0), 680, 5.0, (0.58, 0.90, 1.0))
    add_area_light(scene, "HoloKeyR", (5.5, -5.5, 9.2), (2, 3.0, 2.0), 580, 5.0, (0.95, 0.62, 1.0))

    configure_and_render_3layer(scene, base_col, mid_col, fg_col, "holodeck_arena.blend", "arena_holodeck_base.png", "arena_holodeck_mid.png", "arena_holodeck_fg.png")
    print("HOLODECK_ARENA_COMPLETE")


if __name__ == "__main__":
    builders = {
        "--carnival": build_carnival,
        "--saloon": build_saloon,
        "--tactical": build_tactical,
        "--haunted": build_haunted,
        "--pirate": build_pirate,
        "--holodeck": build_holodeck,
    }
    only = [a for a in sys.argv if a in builders]
    for flag, fn in builders.items():
        if not only or flag in only:
            fn()
