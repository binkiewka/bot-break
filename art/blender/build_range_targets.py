import json
import math
import os
import bpy
from mathutils import Vector

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
ROOT_DIR = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
TEX_DIR = os.path.join(SCRIPT_DIR, "textures")
PH_DIR = os.path.join(ROOT_DIR, "art", "polyhaven")
TMP_DIR = os.path.join(SCRIPT_DIR, "tmp", "range_targets_384")
os.makedirs(TMP_DIR, exist_ok=True)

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
                    d.use = d.type == dev_type
                scene.cycles.device = "GPU"
                if dev_type == "OPTIX":
                    scene.cycles.denoiser = "OPTIX"
                return
        except Exception:
            pass
    scene.cycles.device = "CPU"


def setup_target_studio():
    clear_scene()
    scene = bpy.context.scene
    cam_data = bpy.data.cameras.new("TargetCam")
    cam_data.type = "PERSP"
    cam_data.lens = 72.0
    cam_data.sensor_width = 36.0
    cam_obj = bpy.data.objects.new("TargetCam", cam_data)
    scene.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    cam_pos = Vector((0.30, -5.85, 1.38))
    target = Vector((0.0, 0.0, 0.94))
    cam_obj.location = cam_pos
    cam_obj.rotation_euler = (target - cam_pos).to_track_quat("-Z", "Y").to_euler()

    def add_area(name, loc, tgt, energy, size, color=(1, 1, 1)):
        ld = bpy.data.lights.new(name=name, type="AREA")
        ld.energy = energy
        ld.size = size
        ld.color = color
        lo = bpy.data.objects.new(name, ld)
        scene.collection.objects.link(lo)
        lo.location = loc
        lo.rotation_euler = (Vector(tgt) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()

    add_area("Key", (2.6, -5.0, 4.1), (0, 0, 0.92), 460.0, 2.8, (1.0, 0.96, 0.90))
    add_area("Fill", (-3.2, -3.8, 2.1), (0, 0, 0.92), 210.0, 3.4, (0.80, 0.90, 1.0))
    add_area("Rim", (-1.4, 3.8, 3.5), (0, 0, 1.05), 360.0, 2.4, (0.88, 0.94, 1.0))

    world = bpy.data.worlds.new("TargetWorld")
    scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputWorld")
    bg = nt.nodes.new("ShaderNodeBackground")
    exr_path = os.path.join(PH_DIR, "hdris", "aircraft_workshop_01.exr")
    if os.path.exists(exr_path):
        tc = nt.nodes.new("ShaderNodeTexCoord")
        mp = nt.nodes.new("ShaderNodeMapping")
        mp.inputs["Rotation"].default_value = (0.0, 0.0, math.radians(35.0))
        env = nt.nodes.new("ShaderNodeTexEnvironment")
        env.image = bpy.data.images.load(exr_path, check_existing=True)
        bg.inputs["Strength"].default_value = 0.55
        nt.links.new(tc.outputs["Generated"], mp.inputs["Vector"])
        nt.links.new(mp.outputs["Vector"], env.inputs["Vector"])
        nt.links.new(env.outputs["Color"], bg.inputs["Color"])
    else:
        bg.inputs["Color"].default_value = (0.06, 0.08, 0.12, 1.0)
        bg.inputs["Strength"].default_value = 0.65
    nt.links.new(bg.outputs["Background"], out.inputs["Surface"])

    scene.render.engine = "CYCLES"
    enable_optix_gpu(scene)
    scene.cycles.samples = 56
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
    try:
        scene.view_settings.look = "AgX - Medium High Contrast"
    except Exception:
        pass
    return scene


def make_mat(name, base_color, metallic=0.0, roughness=0.28, coat_weight=0.22, emission_color=(0, 0, 0, 1), emission_strength=0.0):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = base_color
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Coat Weight"].default_value = coat_weight
    bsdf.inputs["Emission Color"].default_value = emission_color
    bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def make_ph_pbr(name, tex_id, scale=1.6, tint=None, metallic=0.0, rough_mult=1.0, bump_strength=0.24, coat_weight=0.10):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Coat Weight"].default_value = coat_weight
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    tc = nt.nodes.new("ShaderNodeTexCoord")
    mp = nt.nodes.new("ShaderNodeMapping")
    mp.inputs["Scale"].default_value = (scale, scale, scale)
    nt.links.new(tc.outputs["Object"], mp.inputs["Vector"])

    tdir = os.path.join(PH_DIR, "textures", tex_id)
    diff_p = os.path.join(tdir, "diff.jpg")
    rough_p = os.path.join(tdir, "rough.jpg")

    if os.path.exists(diff_p):
        img_d = bpy.data.images.load(diff_p, check_existing=True)
        tex_d = nt.nodes.new("ShaderNodeTexImage")
        tex_d.image = img_d
        tex_d.projection = "BOX"
        tex_d.projection_blend = 0.25
        nt.links.new(mp.outputs["Vector"], tex_d.inputs["Vector"])
        if tint is not None:
            mix = nt.nodes.new("ShaderNodeMix")
            mix.data_type = "RGBA"
            mix.blend_type = "MULTIPLY"
            mix.inputs["Factor"].default_value = 1.0
            mix.inputs["B"].default_value = (tint[0], tint[1], tint[2], 1.0)
            nt.links.new(tex_d.outputs["Color"], mix.inputs["A"])
            nt.links.new(mix.outputs["Result"], bsdf.inputs["Base Color"])
        else:
            nt.links.new(tex_d.outputs["Color"], bsdf.inputs["Base Color"])
        if bump_strength > 0:
            bw = nt.nodes.new("ShaderNodeRGBToBW")
            bump = nt.nodes.new("ShaderNodeBump")
            bump.inputs["Strength"].default_value = bump_strength
            bump.inputs["Distance"].default_value = 0.015
            nt.links.new(tex_d.outputs["Color"], bw.inputs["Color"])
            nt.links.new(bw.outputs["Val"], bump.inputs["Height"])
            nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])

    if os.path.exists(rough_p):
        img_r = bpy.data.images.load(rough_p, check_existing=True)
        img_r.colorspace_settings.name = "Non-Color"
        tex_r = nt.nodes.new("ShaderNodeTexImage")
        tex_r.image = img_r
        tex_r.projection = "BOX"
        tex_r.projection_blend = 0.25
        nt.links.new(mp.outputs["Vector"], tex_r.inputs["Vector"])
        if abs(rough_mult - 1.0) > 0.01:
            mul = nt.nodes.new("ShaderNodeMath")
            mul.operation = "MULTIPLY"
            mul.use_clamp = True
            mul.inputs[1].default_value = rough_mult
            nt.links.new(tex_r.outputs["Color"], mul.inputs[0])
            nt.links.new(mul.outputs["Value"], bsdf.inputs["Roughness"])
        else:
            nt.links.new(tex_r.outputs["Color"], bsdf.inputs["Roughness"])
    else:
        bsdf.inputs["Roughness"].default_value = 0.45

    return mat


def make_face_mat(name, filename, roughness=0.38, coat_weight=0.22, bump_strength=0.14, emission_strength=0.0):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Coat Weight"].default_value = coat_weight
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    tc = nt.nodes.new("ShaderNodeTexCoord")
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.extension = "EXTEND"
    img_path = os.path.join(TEX_DIR, filename)
    if os.path.exists(img_path):
        tex.image = bpy.data.images.load(img_path, check_existing=True)
    nt.links.new(tc.outputs["UV"], tex.inputs["Vector"])
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])

    if bump_strength > 0:
        bw = nt.nodes.new("ShaderNodeRGBToBW")
        bump = nt.nodes.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = bump_strength
        bump.inputs["Distance"].default_value = 0.012
        nt.links.new(tex.outputs["Color"], bw.inputs["Color"])
        nt.links.new(bw.outputs["Val"], bump.inputs["Height"])
        nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])

    if emission_strength > 0:
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Emission Color"])
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def add_box(name, size, loc, mat, parent=None, bevel=0.03, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc, rotation=rot)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = size
    bpy.ops.object.transform_apply(scale=True)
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


def add_cyl(name, radius, depth, loc, rot, mat, parent=None, segments=32, bevel=0.015):
    bpy.ops.mesh.primitive_cylinder_add(vertices=segments, radius=radius, depth=depth, location=loc, rotation=rot)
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
    bpy.ops.object.transform_apply(scale=True)
    obj.data.materials.append(mat)
    for p in obj.data.polygons:
        p.use_smooth = True
    if parent:
        obj.parent = parent
    return obj


def add_uv_front_face(name, w, h, loc, mat, parent=None):
    """Creates a front-facing plane (-Y normal facing camera) with upright 0..1 UVs."""
    bpy.ops.mesh.primitive_plane_add(size=1.0, location=loc, rotation=(math.radians(90), 0.0, 0.0))
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = (w, h, 1.0)
    bpy.ops.object.transform_apply(scale=True)
    obj.data.materials.append(mat)
    if parent:
        obj.parent = parent
    return obj


def add_uv_front_disc(name, radius, loc, mat, parent=None, segments=48):
    """Creates a circular front-facing disc (-Y normal) with normalized 0..1 UVs."""
    bpy.ops.mesh.primitive_circle_add(vertices=segments, radius=radius, fill_type="NGON", location=loc, rotation=(math.radians(90), 0.0, 0.0))
    obj = bpy.context.active_object
    obj.name = name
    mesh = obj.data
    uv_layer = mesh.uv_layers.new(name="UVMap")
    for poly in mesh.polygons:
        for loop_idx in poly.loop_indices:
            v = mesh.vertices[mesh.loops[loop_idx].vertex_index].co
            u = 0.5 + (v.x / (2.0 * radius))
            vv = 0.5 + (v.y / (2.0 * radius))
            uv_layer.data[loop_idx].uv = (u, vv)
    mesh.materials.append(mat)
    if parent:
        obj.parent = parent
    return obj


def add_hinge_assembly(root, m_iron, m_brass, m_spine):
    """Heavy cast-iron arcade spring-hinge bracket with coil spring and bolts."""
    add_box("HingeFlange", (0.52, 0.24, 0.10), (0, 0.02, 0.05), m_iron, root, bevel=0.02)
    add_cyl("HingeAxle", 0.085, 0.44, (0, 0.0, 0.14), (0, math.radians(90), 0), m_iron, root, segments=20, bevel=0.01)
    # Brass torsion coil rings
    for ox in (-0.12, -0.06, 0.06, 0.12):
        add_cyl(f"SpringCoil_{ox:.2f}", 0.105, 0.028, (ox, 0.0, 0.14), (0, math.radians(90), 0), m_brass, root, segments=20, bevel=0.006)
    add_box("SpinePost", (0.14, 0.10, 0.50), (0, 0.04, 0.36), m_spine, root, bevel=0.018)
    for oz in (0.24, 0.46):
        add_cyl(f"SpineBolt_{oz:.2f}", 0.028, 0.14, (0, 0.03, oz), (math.radians(90), 0, 0), m_brass, root, segments=6, bevel=0.004)


def add_corner_rivets(root, w, h, z_center, y_front, mat):
    dx = w * 0.43
    dz = h * 0.43
    for sx in (-1, 1):
        for sz in (-1, 1):
            add_cyl(
                f"Rivet_{sx}_{sz}",
                0.030,
                0.035,
                (sx * dx, y_front - 0.01, z_center + sz * dz),
                (math.radians(90), 0, 0),
                mat,
                root,
                segments=12,
                bevel=0.008,
            )


def render_cutout_anim(scene, name, root, is_aerial=False, is_armored=False, mope=False):
    out_dir = os.path.join(TMP_DIR, name)
    os.makedirs(out_dir, exist_ok=True)
    idx = 0

    for i in range(6):
        ph = (i / 6.0) * math.pi * 2.0
        root.location = (0, 0, 0.025 * math.sin(ph) if is_aerial else 0.0)
        if is_aerial:
            root.rotation_euler = (math.radians(14), math.radians(10 * math.sin(ph)), ph)
        else:
            root.rotation_euler = (math.radians(math.sin(ph) * 2.2), math.radians(math.sin(ph) * 3.0), 0)
        root.scale = (1.0, 1.0, 1.0)
        scene.render.filepath = os.path.join(out_dir, f"frame_{idx:02d}.png")
        bpy.ops.render.render(write_still=True)
        idx += 1

    animations = {"travel": {"start": 0, "count": 6, "fps": 10, "loop": True}}

    if is_armored:
        crack_start = idx
        for j in range(4):
            ph = (j / 4.0) * math.pi * 2.0
            root.location = (0, 0, 0)
            root.rotation_euler = (math.radians(-16), math.radians(10 + 4 * math.sin(ph)), math.radians(-8))
            root.scale = (1.0, 1.0, 1.0)
            scene.render.filepath = os.path.join(out_dir, f"frame_{idx:02d}.png")
            bpy.ops.render.render(write_still=True)
            idx += 1
        animations["cracked"] = {"start": crack_start, "count": 4, "fps": 10, "loop": True}

    end_start = idx
    for j in range(6):
        t = j / 5.0
        if is_aerial:
            root.location = (0, 0, -0.25 * t)
            root.rotation_euler = (math.radians(40 * t), math.radians(30 * t), t * 3.2)
            s = max(0.25, 1.0 - 0.65 * t)
            root.scale = (s, s, s)
        elif mope:
            root.location = (0, 0, 0)
            root.rotation_euler = (math.radians(-18 * t), math.radians(math.sin(t * math.pi * 3) * 16), 0)
            root.scale = (1.0, 1.0, 1.0)
        else:
            root.location = (0, 0.25 * t, -0.10 * t)
            root.rotation_euler = (math.radians(-82 * t), 0, math.radians(8 * t))
            root.scale = (1.0, 1.0, 1.0)
        scene.render.filepath = os.path.join(out_dir, f"frame_{idx:02d}.png")
        bpy.ops.render.render(write_still=True)
        idx += 1

    animations["mope" if mope else "recall"] = {"start": end_start, "count": 6, "fps": 14, "loop": False}

    cols = 4
    rows = math.ceil(idx / cols)
    return name, {"frameDir": out_dir, "cols": cols, "rows": rows, "count": idx, "animations": animations}


def make_root(scene, name):
    root = bpy.data.objects.new(name, None)
    scene.collection.objects.link(root)
    return root


def build_all():
    specs = {}
    rot_x90 = (math.radians(90), 0, 0)

    # 1. Classic Wood & Iron Bullseye (+1)
    sc = setup_target_studio()
    root = make_root(sc, "BullseyeRoot")
    m_wood = make_ph_pbr("Wood", "brown_planks_07", scale=1.5, rough_mult=0.95)
    m_iron = make_ph_pbr("Iron", "metal_grate_rusty", scale=2.2, tint=(0.45, 0.45, 0.48), metallic=0.88, rough_mult=0.72)
    m_brass = make_mat("Brass", (0.86, 0.66, 0.26, 1), metallic=0.92, roughness=0.22)
    m_face = make_face_mat("BullFace", "face_bullseye.png", roughness=0.40, coat_weight=0.18)
    add_hinge_assembly(root, m_iron, m_brass, m_wood)
    add_cyl("RimIron", 0.72, 0.10, (0, 0.02, 1.05), rot_x90, m_iron, root, segments=48, bevel=0.02)
    add_cyl("WoodBacking", 0.66, 0.13, (0, 0.0, 1.05), rot_x90, m_wood, root, segments=48, bevel=0.02)
    add_uv_front_disc("BullFaceDisc", 0.64, (0, -0.068, 1.05), m_face, root, segments=48)
    add_cyl("CenterPin", 0.055, 0.04, (0, -0.078, 1.05), rot_x90, m_brass, root, segments=20, bevel=0.008)
    n, cfg = render_cutout_anim(sc, "range_bullseye", root)
    specs[n] = cfg

    # 2. Fairground Painted Tin Duck Plaque (+2)
    sc = setup_target_studio()
    root = make_root(sc, "DuckRoot")
    m_wood = make_ph_pbr("Wood", "dark_wooden_planks", scale=1.6, tint=(0.65, 0.72, 0.78))
    m_brass = make_mat("Brass", (0.88, 0.66, 0.22, 1), metallic=0.92, roughness=0.20)
    m_iron = make_ph_pbr("Iron", "metal_plate_02", scale=2.0, tint=(0.55, 0.58, 0.62), metallic=0.88, rough_mult=0.68)
    m_face = make_face_mat("DuckFace", "face_duck.png", roughness=0.32, coat_weight=0.35)
    add_hinge_assembly(root, m_iron, m_brass, m_iron)
    add_box("DuckFrame", (1.28, 0.11, 1.18), (0, 0.02, 1.06), m_brass, root, bevel=0.03)
    add_box("DuckBoard", (1.20, 0.13, 1.10), (0, 0.0, 1.06), m_wood, root, bevel=0.02)
    add_uv_front_face("DuckFacePlane", 1.16, 1.06, (0, -0.068, 1.06), m_face, root)
    add_corner_rivets(root, 1.18, 1.08, 1.06, -0.068, m_brass)
    n, cfg = render_cutout_anim(sc, "range_duck", root)
    specs[n] = cfg

    # 3. Saloon Outlaw Wooden Cutout (+2)
    sc = setup_target_studio()
    root = make_root(sc, "OutlawRoot")
    m_wood = make_ph_pbr("SaloonWood", "brown_planks_07", scale=1.4, tint=(0.75, 0.62, 0.48))
    m_iron = make_ph_pbr("Iron", "metal_grate_rusty", scale=2.0, tint=(0.42, 0.38, 0.35), metallic=0.86, rough_mult=0.78)
    m_brass = make_mat("Brass", (0.86, 0.64, 0.24, 1), metallic=0.90, roughness=0.24)
    m_face = make_face_mat("OutlawFace", "face_outlaw.png", roughness=0.46, coat_weight=0.10)
    add_hinge_assembly(root, m_iron, m_brass, m_wood)
    add_box("OutlawFrame", (1.26, 0.11, 1.24), (0, 0.02, 1.08), m_iron, root, bevel=0.03)
    add_box("OutlawBoard", (1.18, 0.13, 1.16), (0, 0.0, 1.08), m_wood, root, bevel=0.02)
    add_uv_front_face("OutlawFacePlane", 1.14, 1.12, (0, -0.068, 1.08), m_face, root)
    add_corner_rivets(root, 1.16, 1.14, 1.08, -0.068, m_brass)
    n, cfg = render_cutout_anim(sc, "range_outlaw", root)
    specs[n] = cfg

    # 4. AR500 Armored Ballistic Steel Plate (+3, 2 HP)
    sc = setup_target_studio()
    root = make_root(sc, "ArmorRoot")
    m_steel = make_ph_pbr("AR500Steel", "metal_plate_02", scale=2.2, tint=(0.56, 0.62, 0.70), metallic=0.92, rough_mult=0.62, bump_strength=0.30)
    m_dark = make_ph_pbr("ArmorFrame", "metal_grate_rusty", scale=2.6, tint=(0.28, 0.32, 0.38), metallic=0.88, rough_mult=0.72)
    m_amber = make_mat("ArmorGlow", (1.0, 0.62, 0.10, 1), emission_color=(1.0, 0.60, 0.08, 1), emission_strength=4.2)
    m_brass = make_mat("BoltMetal", (0.78, 0.72, 0.56, 1), metallic=0.92, roughness=0.28)
    add_hinge_assembly(root, m_dark, m_brass, m_dark)
    add_box("ArmorTorsoBack", (1.12, 0.14, 0.90), (0, 0.02, 0.90), m_dark, root, bevel=0.035)
    add_box("ArmorTorso", (1.02, 0.18, 0.80), (0, -0.01, 0.90), m_steel, root, bevel=0.04)
    add_box("ArmorHead", (0.54, 0.18, 0.38), (0, -0.01, 1.48), m_steel, root, bevel=0.04)
    add_box("VisorRecess", (0.40, 0.19, 0.13), (0, -0.02, 1.49), m_dark, root, bevel=0.015)
    add_box("VisorGlow", (0.34, 0.21, 0.07), (0, -0.025, 1.49), m_amber, root, bevel=0.01)
    add_cyl("CoreBezel", 0.26, 0.20, (0, -0.02, 0.90), rot_x90, m_dark, root, segments=32, bevel=0.015)
    add_cyl("CoreGlow", 0.14, 0.23, (0, -0.025, 0.90), rot_x90, m_amber, root, segments=28, bevel=0.01)
    add_corner_rivets(root, 0.94, 0.72, 0.90, -0.10, m_brass)
    n, cfg = render_cutout_anim(sc, "range_armored", root, is_armored=True)
    specs[n] = cfg

    # 5. Competition Terracotta Clay Pigeon (+2, aerial arc)
    sc = setup_target_studio()
    root = make_root(sc, "ClayRoot")
    m_blaze = make_mat("ClayBlaze", (0.98, 0.30, 0.05, 1), roughness=0.24, coat_weight=0.50)
    m_rim = make_mat("ClayRim", (0.98, 0.68, 0.14, 1), roughness=0.28, coat_weight=0.35)
    m_pitch = make_mat("ClayPitch", (0.10, 0.10, 0.12, 1), roughness=0.42)
    rot_tilt = (math.radians(72), 0, 0)
    add_cyl("ClayBaseLip", 0.60, 0.09, (0, 0.03, 0.95), rot_tilt, m_pitch, root, segments=48, bevel=0.015)
    add_cyl("ClayOuterDome", 0.56, 0.12, (0, 0.0, 0.95), rot_tilt, m_blaze, root, segments=48, bevel=0.025)
    add_cyl("ClayRib1", 0.43, 0.15, (0, -0.018, 0.95), rot_tilt, m_rim, root, segments=40, bevel=0.018)
    add_cyl("ClayCrown", 0.26, 0.18, (0, -0.032, 0.95), rot_tilt, m_blaze, root, segments=36, bevel=0.016)
    n, cfg = render_cutout_anim(sc, "range_clay", root, is_aerial=True)
    specs[n] = cfg

    # 6. 24K Solid Cast-Gold Championship Trophy Target (+3)
    sc = setup_target_studio()
    root = make_root(sc, "GoldRoot")
    m_gold = make_mat("Gold24K", (0.98, 0.78, 0.22, 1), metallic=0.98, roughness=0.14, coat_weight=0.30, emission_color=(0.95, 0.70, 0.12, 1), emission_strength=0.18)
    m_dark_wood = make_ph_pbr("TrophyWalnut", "dark_wooden_planks", scale=1.8, tint=(0.45, 0.30, 0.20), rough_mult=0.72, coat_weight=0.40)
    m_ivory = make_mat("IvoryEnamel", (0.96, 0.94, 0.88, 1), roughness=0.18, coat_weight=0.45)
    add_hinge_assembly(root, m_dark_wood, m_gold, m_gold)
    add_cyl("GoldOuterBezel", 0.68, 0.12, (0, 0.02, 1.06), rot_x90, m_gold, root, segments=48, bevel=0.025)
    add_cyl("GoldInnerRing", 0.54, 0.15, (0, 0.0, 1.06), rot_x90, m_dark_wood, root, segments=48, bevel=0.02)
    add_cyl("GoldEnamel", 0.44, 0.17, (0, -0.01, 1.06), rot_x90, m_ivory, root, segments=48, bevel=0.015)
    add_box("GoldStarA", (0.44, 0.20, 0.44), (0, -0.025, 1.06), m_gold, root, bevel=0.03)
    add_box("GoldStarB", (0.44, 0.20, 0.44), (0, -0.025, 1.06), m_gold, root, bevel=0.03, rot=(0, math.radians(45), 0))
    add_cyl("GoldBoss", 0.12, 0.23, (0, -0.035, 1.06), rot_x90, m_gold, root, segments=28, bevel=0.015)
    n, cfg = render_cutout_anim(sc, "range_gold", root)
    specs[n] = cfg

    # 7. Haunted Victorian Ghost Plaque (+2)
    sc = setup_target_studio()
    root = make_root(sc, "GhostRoot")
    m_iron = make_ph_pbr("WroughtIron", "metal_grate_rusty", scale=2.2, tint=(0.30, 0.34, 0.42), metallic=0.88, rough_mult=0.70)
    m_wood = make_ph_pbr("DarkWood", "dark_wooden_planks", scale=1.5, tint=(0.45, 0.48, 0.58))
    m_silver = make_mat("TarnishedSilver", (0.68, 0.74, 0.82, 1), metallic=0.88, roughness=0.28)
    m_face = make_face_mat("GhostFace", "face_ghost.png", roughness=0.36, coat_weight=0.18, emission_strength=0.28)
    add_hinge_assembly(root, m_iron, m_silver, m_iron)
    add_box("GhostFrame", (1.24, 0.11, 1.24), (0, 0.02, 1.08), m_iron, root, bevel=0.03)
    add_box("GhostBoard", (1.16, 0.13, 1.16), (0, 0.0, 1.08), m_wood, root, bevel=0.02)
    add_uv_front_face("GhostFacePlane", 1.12, 1.12, (0, -0.068, 1.08), m_face, root)
    add_corner_rivets(root, 1.14, 1.14, 1.08, -0.068, m_silver)
    n, cfg = render_cutout_anim(sc, "range_ghost", root)
    specs[n] = cfg

    # 8. Pirate Driftwood Skull Target (+2)
    sc = setup_target_studio()
    root = make_root(sc, "PirateRoot")
    m_wood = make_ph_pbr("ShipWood", "dark_wooden_planks", scale=1.5, tint=(0.72, 0.58, 0.42))
    m_iron = make_ph_pbr("SeaIron", "metal_grate_rusty", scale=2.2, tint=(0.40, 0.35, 0.30), metallic=0.85, rough_mult=0.80)
    m_brass = make_mat("ShipBrass", (0.84, 0.62, 0.24, 1), metallic=0.90, roughness=0.28)
    m_face = make_face_mat("PirateFace", "face_pirate.png", roughness=0.44, coat_weight=0.12)
    add_hinge_assembly(root, m_iron, m_brass, m_wood)
    add_box("PirateFrame", (1.26, 0.11, 1.24), (0, 0.02, 1.08), m_iron, root, bevel=0.03)
    add_box("PirateBoard", (1.18, 0.13, 1.16), (0, 0.0, 1.08), m_wood, root, bevel=0.02)
    add_uv_front_face("PirateFacePlane", 1.14, 1.12, (0, -0.068, 1.08), m_face, root)
    add_corner_rivets(root, 1.16, 1.14, 1.08, -0.068, m_brass)
    n, cfg = render_cutout_anim(sc, "range_pirate", root)
    specs[n] = cfg

    # 9. Sci-Fi Titanium Holo-Projector Target (+3)
    sc = setup_target_studio()
    root = make_root(sc, "HoloRoot")
    m_ti = make_ph_pbr("Titanium", "blue_metal_plate", scale=2.2, tint=(0.35, 0.42, 0.52), metallic=0.92, rough_mult=0.52, coat_weight=0.30)
    m_chrome = make_mat("Chrome", (0.82, 0.88, 0.94, 1), metallic=0.95, roughness=0.14)
    m_cyan = make_mat("HoloCyan", (0.10, 0.90, 1.0, 1), emission_color=(0.10, 0.90, 1.0, 1), emission_strength=3.6)
    m_mag = make_mat("HoloMag", (0.96, 0.26, 0.90, 1), emission_color=(0.96, 0.26, 0.90, 1), emission_strength=3.4)
    add_hinge_assembly(root, m_ti, m_chrome, m_ti)
    add_box("OuterFrame", (0.94, 0.08, 0.94), (0, 0.01, 1.06), m_ti, root, bevel=0.025, rot=(0, math.radians(45), 0))
    add_box("DiamondCyan", (0.84, 0.11, 0.84), (0, -0.005, 1.06), m_cyan, root, bevel=0.02, rot=(0, math.radians(45), 0))
    add_box("DiamondDark", (0.58, 0.14, 0.58), (0, -0.015, 1.06), m_ti, root, bevel=0.02, rot=(0, math.radians(45), 0))
    add_box("DiamondMag", (0.30, 0.17, 0.30), (0, -0.025, 1.06), m_mag, root, bevel=0.015, rot=(0, math.radians(45), 0))
    n, cfg = render_cutout_anim(sc, "range_holo", root)
    specs[n] = cfg

    # 10. Friendly Civilian Training Plaque (-1 distractor)
    sc = setup_target_studio()
    root = make_root(sc, "CivRoot")
    m_steel = make_ph_pbr("BlueSteel", "blue_metal_plate", scale=2.0, tint=(0.45, 0.72, 1.0), metallic=0.82, rough_mult=0.65)
    m_safe = make_mat("SafeLED", (0.14, 0.92, 0.48, 1), emission_color=(0.14, 0.92, 0.48, 1), emission_strength=3.0)
    m_chrome = make_mat("Chrome", (0.82, 0.86, 0.92, 1), metallic=0.90, roughness=0.22)
    m_face = make_face_mat("CivFace", "face_civilian.png", roughness=0.35, coat_weight=0.22)
    add_hinge_assembly(root, m_steel, m_chrome, m_steel)
    add_box("CivFrame", (1.26, 0.11, 1.24), (0, 0.02, 1.08), m_steel, root, bevel=0.03)
    add_box("CivSafeBar", (0.82, 0.14, 0.08), (0, -0.01, 1.72), m_safe, root, bevel=0.015)
    add_box("CivBoard", (1.18, 0.13, 1.16), (0, 0.0, 1.08), m_steel, root, bevel=0.02)
    add_uv_front_face("CivFacePlane", 1.14, 1.12, (0, -0.068, 1.08), m_face, root)
    add_corner_rivets(root, 1.16, 1.14, 1.08, -0.068, m_chrome)
    n, cfg = render_cutout_anim(sc, "range_civilian", root, mope=True)
    specs[n] = cfg

    # 11. Fairground Mascot Bear Plaque (-2 distractor)
    sc = setup_target_studio()
    root = make_root(sc, "MascotRoot")
    m_wood = make_ph_pbr("OakWood", "brown_planks_07", scale=1.5, tint=(0.92, 0.76, 0.56), rough_mult=0.82, coat_weight=0.25)
    m_brass = make_mat("WarmBrass", (0.90, 0.68, 0.24, 1), metallic=0.90, roughness=0.22)
    m_face = make_face_mat("MascotFace", "face_mascot.png", roughness=0.38, coat_weight=0.20)
    add_hinge_assembly(root, m_wood, m_brass, m_wood)
    add_box("MascotFrame", (1.26, 0.11, 1.24), (0, 0.02, 1.08), m_brass, root, bevel=0.03)
    add_box("MascotBoard", (1.18, 0.13, 1.16), (0, 0.0, 1.08), m_wood, root, bevel=0.02)
    add_uv_front_face("MascotFacePlane", 1.14, 1.12, (0, -0.068, 1.08), m_face, root)
    add_corner_rivets(root, 1.16, 1.14, 1.08, -0.068, m_brass)
    n, cfg = render_cutout_anim(sc, "range_mascot", root, mope=True)
    specs[n] = cfg

    # 12. Cast-Iron Riveted Hazard Bomb (1.5s jam distractor)
    sc = setup_target_studio()
    root = make_root(sc, "BombRoot")
    m_iron = make_ph_pbr("CastIron", "metal_plate_02", scale=2.4, tint=(0.24, 0.26, 0.30), metallic=0.90, rough_mult=0.68, bump_strength=0.30)
    m_warn = make_mat("WarnYellow", (1.0, 0.76, 0.06, 1), roughness=0.28, coat_weight=0.25, emission_color=(1.0, 0.70, 0.04, 1), emission_strength=1.2)
    m_brass = make_mat("FuseBrass", (0.82, 0.62, 0.24, 1), metallic=0.90, roughness=0.28)
    m_spark = make_mat("FuseSpark", (1.0, 0.40, 0.08, 1), emission_color=(1.0, 0.45, 0.10, 1), emission_strength=6.5)
    add_hinge_assembly(root, m_iron, m_brass, m_iron)
    add_sphere("BombBody", 0.56, (0, 0.0, 0.98), (1.0, 0.55, 1.0), m_iron, root, segments=36, rings=24)
    add_box("WarnBand", (0.96, 0.36, 0.20), (0, -0.04, 0.98), m_warn, root, bevel=0.03)
    add_cyl("FuseCollar", 0.15, 0.20, (0, 0, 1.54), (0, 0, 0), m_brass, root, segments=20, bevel=0.015)
    add_cyl("FuseCord", 0.045, 0.20, (0.04, -0.01, 1.68), (0, math.radians(-18), 0), m_iron, root, segments=12, bevel=0.005)
    add_sphere("FuseFlare", 0.14, (0.09, -0.02, 1.79), (1.0, 1.0, 1.0), m_spark, root, segments=20, rings=14)
    n, cfg = render_cutout_anim(sc, "range_bomb", root, mope=True)
    specs[n] = cfg

    with open(os.path.join(TMP_DIR, "pack_specs.json"), "w") as f:
        json.dump(specs, f, indent=2)
    print("ALL_12_RANGE_TARGETS_COMPLETE")


if __name__ == "__main__":
    build_all()
