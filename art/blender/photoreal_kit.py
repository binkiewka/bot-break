#!/usr/bin/env python3
"""Shared Photorealistic PBR, AmbientCG, Light Painter Gobo & Cycles 5.2 Finishing Kit.

Used by both `build_range_arenas.py` and `build_depot_arenas.py` to deliver
photorealistic offline-baked gameplay arenas with:
  - Full AmbientCG 2K scanned PBR sets (~/.cache/ambientcg/) with real
    Color, Roughness, Metalness, Displacement-driven Bump, and Scanned + Live AO
  - Light Painter-inspired gridded softbox Area Lights (`spread`), physical Kelvin
    color temperatures, and Cycles Procedural Light Gobos (Noise / Voronoi / Wave)
  - Specialty photoreal shaders (cratered lunar moon, atmospheric exoplanet,
    crusted molten basalt magma, worn conveyor rubber, frosted glass, lit interiors)
  - Bounded volumetric light-shaft haze, subtle high-f-stop cinema DoF, and
    Blender 5.2 Compositor Fog Glow glare isolated strictly to opaque base passes.
"""
import math
import os
from pathlib import Path
import bpy
from mathutils import Vector

AMBIENTCG_CACHE = Path.home() / ".cache" / "ambientcg"


def _find_acg_map(mat_dir: Path, suffix: str):
    if not mat_dir.is_dir():
        return None
    low = suffix.lower()
    for fname in sorted(os.listdir(mat_dir)):
        if fname.lower().endswith(low):
            return str(mat_dir / fname)
    return None


def make_ambientcg_pbr(
    name: str,
    mat_id: str,
    resolution: str = "2K",
    scale=(0.35, 0.35, 0.35),
    rot_deg=(0.0, 0.0, 0.0),
    tint=(1.0, 1.0, 1.0, 1.0),
    tint_fac: float = 0.0,
    rough_mul: float = 1.0,
    rough_bias: float = 0.0,
    bump_strength: float = 0.42,
    bump_distance: float = 0.032,
    metallic: float = None,
    coat: float = 0.0,
    coat_roughness: float = 0.06,
    ao_distance: float = 0.65,
    ao_darkness: float = 0.42,
    macro_var: float = 0.14,
    use_uv: bool = False,
):
    """Build a photorealistic Cycles PBR material from cached AmbientCG 2K maps
    with real Displacement bump (or UV NormalGL), Metalness, Roughness breakup,
    and raytraced Ambient Occlusion crevice grounding."""
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")

    tc = nt.nodes.new("ShaderNodeTexCoord")
    mp = nt.nodes.new("ShaderNodeMapping")
    mp.inputs["Scale"].default_value = scale
    mp.inputs["Rotation"].default_value = tuple(math.radians(a) for a in rot_deg)
    nt.links.new(tc.outputs["UV" if use_uv else "Object"], mp.inputs["Vector"])

    mat_dir = AMBIENTCG_CACHE / f"{mat_id}_{resolution}"
    color_path = _find_acg_map(mat_dir, "_Color.jpg") or _find_acg_map(mat_dir, "_Color.png")
    rough_path = _find_acg_map(mat_dir, "_Roughness.jpg") or _find_acg_map(mat_dir, "_Roughness.png")
    metal_path = _find_acg_map(mat_dir, "_Metalness.jpg") or _find_acg_map(mat_dir, "_Metalness.png")
    disp_path = _find_acg_map(mat_dir, "_Displacement.jpg") or _find_acg_map(mat_dir, "_Displacement.png")
    norm_path = _find_acg_map(mat_dir, "_NormalGL.jpg") or _find_acg_map(mat_dir, "_NormalGL.png")
    ao_path = _find_acg_map(mat_dir, "_AmbientOcclusion.jpg") or _find_acg_map(mat_dir, "_AmbientOcclusion.png")

    proj = "FLAT" if use_uv else "BOX"
    blend = 0.0 if use_uv else 0.28

    def load_tex(path: str, non_color: bool = False):
        node = nt.nodes.new("ShaderNodeTexImage")
        img = bpy.data.images.load(path, check_existing=True)
        if non_color:
            img.colorspace_settings.name = "Non-Color"
        node.image = img
        node.projection = proj
        node.projection_blend = blend
        nt.links.new(mp.outputs["Vector"], node.inputs["Vector"])
        return node

    # --- Base Color + optional tint + scanned AO + live Cycles AO crevice grime ---
    color_out = None
    if color_path:
        c_tex = load_tex(color_path, non_color=False)
        color_out = c_tex.outputs["Color"]

        if tint_fac > 0.001:
            mix_t = nt.nodes.new("ShaderNodeMix")
            mix_t.data_type = "RGBA"
            mix_t.blend_type = "MULTIPLY"
            mix_t.inputs["Factor"].default_value = tint_fac
            mix_t.inputs["B"].default_value = tint
            nt.links.new(color_out, mix_t.inputs["A"])
            color_out = mix_t.outputs["Result"]

        if ao_path:
            ao_tex = load_tex(ao_path, non_color=True)
            mix_sao = nt.nodes.new("ShaderNodeMix")
            mix_sao.data_type = "RGBA"
            mix_sao.blend_type = "MULTIPLY"
            mix_sao.inputs["Factor"].default_value = 0.45
            nt.links.new(color_out, mix_sao.inputs["A"])
            nt.links.new(ao_tex.outputs["Color"], mix_sao.inputs["B"])
            color_out = mix_sao.outputs["Result"]
    else:
        bsdf.inputs["Base Color"].default_value = tint

    # Live Cycles Ambient Occlusion crevice grime (grounds wall/floor/prop contact!)
    if color_out is not None and ao_darkness > 0.001:
        ao_node = nt.nodes.new("ShaderNodeAmbientOcclusion")
        ao_node.samples = 16
        ao_node.inputs["Distance"].default_value = ao_distance
        ramp = nt.nodes.new("ShaderNodeValToRGB")
        ramp.color_ramp.elements[0].position = 0.18
        ramp.color_ramp.elements[0].color = (1.0 - ao_darkness, 1.0 - ao_darkness, 1.0 - ao_darkness, 1.0)
        ramp.color_ramp.elements[1].position = 0.88
        ramp.color_ramp.elements[1].color = (1.0, 1.0, 1.0, 1.0)
        nt.links.new(ao_node.outputs["AO"], ramp.inputs["Fac"])

        mix_ao = nt.nodes.new("ShaderNodeMix")
        mix_ao.data_type = "RGBA"
        mix_ao.blend_type = "MULTIPLY"
        mix_ao.inputs["Factor"].default_value = 1.0
        nt.links.new(color_out, mix_ao.inputs["A"])
        nt.links.new(ramp.outputs["Color"], mix_ao.inputs["B"])
        nt.links.new(mix_ao.outputs["Result"], bsdf.inputs["Base Color"])
    elif color_out is not None:
        nt.links.new(color_out, bsdf.inputs["Base Color"])

    # --- Real Roughness + subtle macro weathering variation (kills tiling sheen) ---
    if rough_path:
        r_tex = load_tex(rough_path, non_color=True)
        r_sig = r_tex.outputs["Color"]

        if abs(rough_mul - 1.0) > 0.005:
            r_mul_node = nt.nodes.new("ShaderNodeMath")
            r_mul_node.operation = "MULTIPLY"
            r_mul_node.use_clamp = True
            r_mul_node.inputs[1].default_value = rough_mul
            nt.links.new(r_sig, r_mul_node.inputs[0])
            r_sig = r_mul_node.outputs["Value"]

        if abs(rough_bias) > 0.005:
            r_add = nt.nodes.new("ShaderNodeMath")
            r_add.operation = "ADD"
            r_add.use_clamp = True
            r_add.inputs[1].default_value = rough_bias
            nt.links.new(r_sig, r_add.inputs[0])
            r_sig = r_add.outputs["Value"]

        if macro_var > 0.005:
            mn = nt.nodes.new("ShaderNodeTexNoise")
            mn.inputs["Scale"].default_value = 0.42
            mn.inputs["Detail"].default_value = 4.0
            mn.inputs["Roughness"].default_value = 0.55
            nt.links.new(tc.outputs["Object"], mn.inputs["Vector"])
            mr = nt.nodes.new("ShaderNodeMapRange")
            mr.inputs["From Min"].default_value = 0.25
            mr.inputs["From Max"].default_value = 0.75
            mr.inputs["To Min"].default_value = max(0.55, 1.0 - macro_var)
            mr.inputs["To Max"].default_value = min(1.45, 1.0 + macro_var)
            nt.links.new(mn.outputs["Fac"], mr.inputs["Value"])
            r_mod = nt.nodes.new("ShaderNodeMath")
            r_mod.operation = "MULTIPLY"
            r_mod.use_clamp = True
            nt.links.new(r_sig, r_mod.inputs[0])
            nt.links.new(mr.outputs["Result"], r_mod.inputs[1])
            r_sig = r_mod.outputs["Value"]

        nt.links.new(r_sig, bsdf.inputs["Roughness"])
    else:
        bsdf.inputs["Roughness"].default_value = min(0.95, 0.48 * rough_mul)

    # --- Real Metalness ---
    if metallic is not None:
        bsdf.inputs["Metallic"].default_value = metallic
    elif metal_path:
        m_tex = load_tex(metal_path, non_color=True)
        nt.links.new(m_tex.outputs["Color"], bsdf.inputs["Metallic"])

    # --- Real Relief: UV NormalGL or BOX Displacement->Bump (zero tangent seams!) ---
    if bump_strength > 0.001:
        if use_uv and norm_path:
            n_tex = load_tex(norm_path, non_color=True)
            nmap = nt.nodes.new("ShaderNodeNormalMap")
            nmap.inputs["Strength"].default_value = bump_strength
            nt.links.new(n_tex.outputs["Color"], nmap.inputs["Color"])
            nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])
        elif disp_path:
            d_tex = load_tex(disp_path, non_color=True)
            bmp = nt.nodes.new("ShaderNodeBump")
            bmp.inputs["Strength"].default_value = bump_strength
            bmp.inputs["Distance"].default_value = bump_distance
            nt.links.new(d_tex.outputs["Color"], bmp.inputs["Height"])
            nt.links.new(bmp.outputs["Normal"], bsdf.inputs["Normal"])

    bsdf.inputs["Coat Weight"].default_value = coat
    bsdf.inputs["Coat Roughness"].default_value = coat_roughness
    return mat


def add_ao_grounding(mat, ao_distance: float = 0.55, ao_darkness: float = 0.38):
    """Inject live Cycles AO crevice grime into any existing Principled BSDF material."""
    if not mat or not mat.use_nodes:
        return mat
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    if not bsdf:
        return mat
    bc_in = bsdf.inputs["Base Color"]
    if not bc_in.is_linked:
        return mat
    orig_from = bc_in.links[0].from_socket
    nt.links.remove(bc_in.links[0])

    ao_node = nt.nodes.new("ShaderNodeAmbientOcclusion")
    ao_node.samples = 16
    ao_node.inputs["Distance"].default_value = ao_distance
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.16
    ramp.color_ramp.elements[0].color = (1.0 - ao_darkness, 1.0 - ao_darkness, 1.0 - ao_darkness, 1.0)
    ramp.color_ramp.elements[1].position = 0.88
    ramp.color_ramp.elements[1].color = (1.0, 1.0, 1.0, 1.0)
    nt.links.new(ao_node.outputs["AO"], ramp.inputs["Fac"])

    mix_ao = nt.nodes.new("ShaderNodeMix")
    mix_ao.data_type = "RGBA"
    mix_ao.blend_type = "MULTIPLY"
    mix_ao.inputs["Factor"].default_value = 1.0
    nt.links.new(orig_from, mix_ao.inputs["A"])
    nt.links.new(ramp.outputs["Color"], mix_ao.inputs["B"])
    nt.links.new(mix_ao.outputs["Result"], bc_in)
    return mat


# =========================================================================
# Photorealistic Procedural Specialty Shaders
# =========================================================================
def make_cratered_moon_mat(name: str = "HauntMoonRealistic"):
    """Procedural photorealistic cratered full moon with dark lunar maria & silvery limb glow."""
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    tc = nt.nodes.new("ShaderNodeTexCoord")

    # Large-scale dark maria basins
    maria = nt.nodes.new("ShaderNodeTexNoise")
    maria.inputs["Scale"].default_value = 1.65
    maria.inputs["Detail"].default_value = 8.0
    maria.inputs["Roughness"].default_value = 0.62
    nt.links.new(tc.outputs["Object"], maria.inputs["Vector"])

    # Voronoi impact craters
    crater = nt.nodes.new("ShaderNodeTexVoronoi")
    crater.feature = "F1"
    crater.inputs["Scale"].default_value = 4.2
    nt.links.new(tc.outputs["Object"], crater.inputs["Vector"])

    crater_fine = nt.nodes.new("ShaderNodeTexVoronoi")
    crater_fine.feature = "F1"
    crater_fine.inputs["Scale"].default_value = 11.5
    nt.links.new(tc.outputs["Object"], crater_fine.inputs["Vector"])

    mix_h = nt.nodes.new("ShaderNodeMix")
    mix_h.data_type = "FLOAT"
    mix_h.inputs["Factor"].default_value = 0.32
    nt.links.new(maria.outputs["Fac"], mix_h.inputs["A"])
    nt.links.new(crater.outputs["Distance"], mix_h.inputs["B"])

    mix_h2 = nt.nodes.new("ShaderNodeMix")
    mix_h2.data_type = "FLOAT"
    mix_h2.inputs["Factor"].default_value = 0.20
    nt.links.new(mix_h.outputs["Result"], mix_h2.inputs["A"])
    nt.links.new(crater_fine.outputs["Distance"], mix_h2.inputs["B"])

    ramp = nt.nodes.new("ShaderNodeValToRGB")
    e0 = ramp.color_ramp.elements[0]
    e0.position = 0.28
    e0.color = (0.28, 0.34, 0.48, 1.0)   # Dark basaltic lunar maria
    e1 = ramp.color_ramp.elements[1]
    e1.position = 0.74
    e1.color = (0.86, 0.91, 1.0, 1.0)    # Bright lunar highlands
    e_mid = ramp.color_ramp.elements.new(0.50)
    e_mid.color = (0.58, 0.65, 0.80, 1.0)
    nt.links.new(mix_h2.outputs["Result"], ramp.inputs["Fac"])

    # Soft lunar limb glow via Layer Weight (Facing)
    lw = nt.nodes.new("ShaderNodeLayerWeight")
    lw.inputs["Blend"].default_value = 0.35
    lim_ramp = nt.nodes.new("ShaderNodeValToRGB")
    lim_ramp.color_ramp.elements[0].position = 0.0
    lim_ramp.color_ramp.elements[0].color = (1.0, 1.0, 1.0, 1.0)
    lim_ramp.color_ramp.elements[1].position = 0.85
    lim_ramp.color_ramp.elements[1].color = (0.55, 0.72, 1.0, 1.0)
    nt.links.new(lw.outputs["Facing"], lim_ramp.inputs["Fac"])

    mix_col = nt.nodes.new("ShaderNodeMix")
    mix_col.data_type = "RGBA"
    mix_col.blend_type = "MULTIPLY"
    mix_col.inputs["Factor"].default_value = 0.75
    nt.links.new(ramp.outputs["Color"], mix_col.inputs["A"])
    nt.links.new(lim_ramp.outputs["Color"], mix_col.inputs["B"])

    bmp = nt.nodes.new("ShaderNodeBump")
    bmp.inputs["Strength"].default_value = 0.35
    bmp.inputs["Distance"].default_value = 0.06
    nt.links.new(mix_h2.outputs["Result"], bmp.inputs["Height"])

    bsdf.inputs["Roughness"].default_value = 0.96
    bsdf.inputs["Specular IOR Level"].default_value = 0.02
    nt.links.new(mix_col.outputs["Result"], bsdf.inputs["Base Color"])
    nt.links.new(mix_col.outputs["Result"], bsdf.inputs["Emission Color"])
    bsdf.inputs["Emission Strength"].default_value = 1.95
    nt.links.new(bmp.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


def make_exoplanet_mat(
    name: str = "AtmosphericPlanet",
    ocean_col=(0.015, 0.09, 0.22, 1.0),
    land_col=(0.06, 0.24, 0.32, 1.0),
    atmo_col=(0.14, 0.68, 1.0, 1.0),
    sun_dir=(-0.65, -0.35, 0.68),
):
    """Photorealistic planet with continents, swirling cloud layer, shadow terminator,
    and Rayleigh atmospheric limb glow — zero indoor reflection artifacts!"""
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    tc = nt.nodes.new("ShaderNodeTexCoord")
    geo = nt.nodes.new("ShaderNodeNewGeometry")

    # Continents
    n_land = nt.nodes.new("ShaderNodeTexNoise")
    n_land.inputs["Scale"].default_value = 1.85
    n_land.inputs["Detail"].default_value = 9.0
    n_land.inputs["Roughness"].default_value = 0.60
    nt.links.new(tc.outputs["Object"], n_land.inputs["Vector"])

    r_land = nt.nodes.new("ShaderNodeValToRGB")
    r_land.color_ramp.elements[0].position = 0.44
    r_land.color_ramp.elements[0].color = ocean_col
    r_land.color_ramp.elements[1].position = 0.62
    r_land.color_ramp.elements[1].color = land_col
    nt.links.new(n_land.outputs["Fac"], r_land.inputs["Fac"])

    # Swirling atmospheric cloud bands
    mp_c = nt.nodes.new("ShaderNodeMapping")
    mp_c.inputs["Scale"].default_value = (1.1, 1.1, 2.8)
    nt.links.new(tc.outputs["Object"], mp_c.inputs["Vector"])
    n_cloud = nt.nodes.new("ShaderNodeTexNoise")
    n_cloud.inputs["Scale"].default_value = 2.4
    n_cloud.inputs["Detail"].default_value = 8.0
    n_cloud.inputs["Distortion"].default_value = 2.6
    nt.links.new(mp_c.outputs["Vector"], n_cloud.inputs["Vector"])

    r_cloud = nt.nodes.new("ShaderNodeValToRGB")
    r_cloud.color_ramp.elements[0].position = 0.46
    r_cloud.color_ramp.elements[0].color = (0.0, 0.0, 0.0, 1.0)
    r_cloud.color_ramp.elements[1].position = 0.74
    r_cloud.color_ramp.elements[1].color = (0.90, 0.96, 1.0, 1.0)
    nt.links.new(n_cloud.outputs["Fac"], r_cloud.inputs["Fac"])

    surf_mix = nt.nodes.new("ShaderNodeMix")
    surf_mix.data_type = "RGBA"
    surf_mix.blend_type = "SCREEN"
    surf_mix.inputs["Factor"].default_value = 0.88
    nt.links.new(r_land.outputs["Color"], surf_mix.inputs["A"])
    nt.links.new(r_cloud.outputs["Color"], surf_mix.inputs["B"])

    # Solar terminator (Dot(Normal, sun_dir)) so half the planet curves into deep space night
    sun_v = Vector(sun_dir).normalized()
    vdot = nt.nodes.new("ShaderNodeVectorMath")
    vdot.operation = "DOT_PRODUCT"
    vdot.inputs[1].default_value = (sun_v.x, sun_v.y, sun_v.z)
    nt.links.new(geo.outputs["Normal"], vdot.inputs[0])

    term_mr = nt.nodes.new("ShaderNodeMapRange")
    term_mr.inputs["From Min"].default_value = -0.18
    term_mr.inputs["From Max"].default_value = 0.55
    term_mr.inputs["To Min"].default_value = 0.04
    term_mr.inputs["To Max"].default_value = 1.0
    nt.links.new(vdot.outputs["Value"], term_mr.inputs["Value"])

    lit_surf = nt.nodes.new("ShaderNodeMix")
    lit_surf.data_type = "RGBA"
    lit_surf.blend_type = "MULTIPLY"
    lit_surf.inputs["Factor"].default_value = 1.0
    nt.links.new(surf_mix.outputs["Result"], lit_surf.inputs["A"])
    nt.links.new(term_mr.outputs["Result"], lit_surf.inputs["B"])

    # Rayleigh atmospheric Fresnel limb halo (modulated by sun terminator!)
    lw = nt.nodes.new("ShaderNodeLayerWeight")
    lw.inputs["Blend"].default_value = 0.34
    atmo_ramp = nt.nodes.new("ShaderNodeValToRGB")
    atmo_ramp.color_ramp.elements[0].position = 0.38
    atmo_ramp.color_ramp.elements[0].color = (0.0, 0.0, 0.0, 1.0)
    atmo_ramp.color_ramp.elements[1].position = 0.88
    atmo_ramp.color_ramp.elements[1].color = atmo_col
    nt.links.new(lw.outputs["Facing"], atmo_ramp.inputs["Fac"])

    atmo_lit = nt.nodes.new("ShaderNodeMix")
    atmo_lit.data_type = "RGBA"
    atmo_lit.blend_type = "MULTIPLY"
    atmo_lit.inputs["Factor"].default_value = 0.85
    nt.links.new(atmo_ramp.outputs["Color"], atmo_lit.inputs["A"])
    nt.links.new(term_mr.outputs["Result"], atmo_lit.inputs["B"])

    final_em = nt.nodes.new("ShaderNodeMix")
    final_em.data_type = "RGBA"
    final_em.blend_type = "ADD"
    final_em.inputs["Factor"].default_value = 1.0
    nt.links.new(lit_surf.outputs["Result"], final_em.inputs["A"])
    nt.links.new(atmo_lit.outputs["Result"], final_em.inputs["B"])

    # Matte zero-specular surface driven purely by space emission so indoor frames NEVER reflect on it!
    bsdf.inputs["Base Color"].default_value = (0.0, 0.0, 0.0, 1.0)
    bsdf.inputs["Roughness"].default_value = 1.0
    bsdf.inputs["Specular IOR Level"].default_value = 0.0
    nt.links.new(final_em.outputs["Result"], bsdf.inputs["Emission Color"])
    bsdf.inputs["Emission Strength"].default_value = 1.75
    return mat


def make_molten_slag_mat(name: str = "MoltenSlag", scale: float = 4.2, emission_strength: float = 5.5):
    """Dark cooled volcanic slag crust veined with white-hot molten orange-gold magma cracks."""
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    tc = nt.nodes.new("ShaderNodeTexCoord")

    # Distort Voronoi cracks with Noise for organic cooled magma plates
    n_dist = nt.nodes.new("ShaderNodeTexNoise")
    n_dist.inputs["Scale"].default_value = scale * 0.65
    n_dist.inputs["Detail"].default_value = 6.0
    nt.links.new(tc.outputs["Object"], n_dist.inputs["Vector"])

    v_mix = nt.nodes.new("ShaderNodeMix")
    v_mix.data_type = "VECTOR"
    v_mix.inputs["Factor"].default_value = 0.24
    nt.links.new(tc.outputs["Object"], v_mix.inputs["A"])
    nt.links.new(n_dist.outputs["Color"], v_mix.inputs["B"])

    vor = nt.nodes.new("ShaderNodeTexVoronoi")
    vor.feature = "DISTANCE_TO_EDGE"
    vor.inputs["Scale"].default_value = scale
    nt.links.new(v_mix.outputs["Result"], vor.inputs["Vector"])

    # Glowing fissures (near edge = 0 -> bright white-gold; crust interior -> dark black-red)
    em_ramp = nt.nodes.new("ShaderNodeValToRGB")
    e0 = em_ramp.color_ramp.elements[0]
    e0.position = 0.02
    e0.color = (1.0, 0.85, 0.35, 1.0)    # White-gold molten core
    e1 = em_ramp.color_ramp.elements[1]
    e1.position = 0.32
    e1.color = (0.015, 0.004, 0.002, 1.0) # Dark cooled slag
    e_mid = em_ramp.color_ramp.elements.new(0.14)
    e_mid.color = (1.0, 0.24, 0.02, 1.0)  # Fiery molten orange
    nt.links.new(vor.outputs["Distance"], em_ramp.inputs["Fac"])

    bmp = nt.nodes.new("ShaderNodeBump")
    bmp.inputs["Strength"].default_value = 0.65
    bmp.inputs["Distance"].default_value = 0.05
    nt.links.new(vor.outputs["Distance"], bmp.inputs["Height"])

    bsdf.inputs["Base Color"].default_value = (0.04, 0.032, 0.030, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.86
    nt.links.new(em_ramp.outputs["Color"], bsdf.inputs["Emission Color"])
    bsdf.inputs["Emission Strength"].default_value = emission_strength
    nt.links.new(bmp.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


def make_warm_window_mat(
    name: str,
    inner_color=(1.0, 0.62, 0.20, 1.0),
    outer_color=(0.35, 0.14, 0.04, 1.0),
    emission_strength: float = 2.6,
    stripe_scale: float = 3.5,
):
    """Photorealistic lit interior window with subtle curtain/room-depth gradient & dusty glass sheen."""
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    tc = nt.nodes.new("ShaderNodeTexCoord")

    n_room = nt.nodes.new("ShaderNodeTexNoise")
    n_room.inputs["Scale"].default_value = stripe_scale
    n_room.inputs["Detail"].default_value = 5.0
    n_room.inputs["Distortion"].default_value = 0.6
    nt.links.new(tc.outputs["Object"], n_room.inputs["Vector"])

    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.24
    ramp.color_ramp.elements[0].color = outer_color
    ramp.color_ramp.elements[1].position = 0.78
    ramp.color_ramp.elements[1].color = inner_color
    nt.links.new(n_room.outputs["Fac"], ramp.inputs["Fac"])

    bsdf.inputs["Roughness"].default_value = 0.22
    bsdf.inputs["Coat Weight"].default_value = 0.65
    bsdf.inputs["Coat Roughness"].default_value = 0.08
    nt.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(ramp.outputs["Color"], bsdf.inputs["Emission Color"])
    bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def make_conveyor_rubber_mat(name: str = "IndustrialRubberBelt", tint=(0.08, 0.09, 0.11, 1.0)):
    """AmbientCG Rubber004 conveyor belt with longitudinal bot-wear polish tracks."""
    mat = make_ambientcg_pbr(
        name=name,
        mat_id="Rubber004",
        scale=(0.85, 0.85, 0.85),
        tint=tint,
        tint_fac=0.88,
        rough_mul=1.05,
        bump_strength=0.45,
        ao_distance=0.45,
        ao_darkness=0.45,
        macro_var=0.22,
    )
    return mat


def make_frosted_glass_mat(name: str = "CondensationGlass", tint=(0.14, 0.30, 0.36, 1.0), frost_scale: float = 6.5):
    """Refractive architectural glass with procedural frost/condensation micro-droplet roughness."""
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    tc = nt.nodes.new("ShaderNodeTexCoord")

    n_frost = nt.nodes.new("ShaderNodeTexNoise")
    n_frost.inputs["Scale"].default_value = frost_scale
    n_frost.inputs["Detail"].default_value = 7.0
    n_frost.inputs["Roughness"].default_value = 0.68
    nt.links.new(tc.outputs["Object"], n_frost.inputs["Vector"])

    mr_r = nt.nodes.new("ShaderNodeMapRange")
    mr_r.inputs["From Min"].default_value = 0.28
    mr_r.inputs["From Max"].default_value = 0.72
    mr_r.inputs["To Min"].default_value = 0.04
    mr_r.inputs["To Max"].default_value = 0.28
    nt.links.new(n_frost.outputs["Fac"], mr_r.inputs["Value"])

    bmp = nt.nodes.new("ShaderNodeBump")
    bmp.inputs["Strength"].default_value = 0.12
    bmp.inputs["Distance"].default_value = 0.015
    nt.links.new(n_frost.outputs["Fac"], bmp.inputs["Height"])

    bsdf.inputs["Base Color"].default_value = tint
    bsdf.inputs["Transmission Weight"].default_value = 0.84
    bsdf.inputs["IOR"].default_value = 1.48
    bsdf.inputs["Coat Weight"].default_value = 0.65
    bsdf.inputs["Coat Roughness"].default_value = 0.03
    nt.links.new(mr_r.outputs["Result"], bsdf.inputs["Roughness"])
    nt.links.new(bmp.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


def make_ocean_water_mat(name: str = "MoonlitOceanWater", color=(0.006, 0.035, 0.080, 1.0), bump: float = 0.34):
    """Multi-octave ocean swell + fine wind ripples with realistic water Fresnel."""
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    tc = nt.nodes.new("ShaderNodeTexCoord")

    swell = nt.nodes.new("ShaderNodeTexWave")
    swell.wave_type = "BANDS"
    swell.bands_direction = "Y"
    swell.inputs["Scale"].default_value = 1.8
    swell.inputs["Distortion"].default_value = 5.5
    swell.inputs["Detail"].default_value = 4.0

    chop = nt.nodes.new("ShaderNodeTexNoise")
    chop.inputs["Scale"].default_value = 5.2
    chop.inputs["Detail"].default_value = 9.0
    chop.inputs["Roughness"].default_value = 0.58

    mix_w = nt.nodes.new("ShaderNodeMix")
    mix_w.data_type = "FLOAT"
    mix_w.inputs["Factor"].default_value = 0.48
    nt.links.new(tc.outputs["Object"], swell.inputs["Vector"])
    nt.links.new(tc.outputs["Object"], chop.inputs["Vector"])
    nt.links.new(swell.outputs["Fac"], mix_w.inputs["A"])
    nt.links.new(chop.outputs["Fac"], mix_w.inputs["B"])

    bmp = nt.nodes.new("ShaderNodeBump")
    bmp.inputs["Strength"].default_value = bump
    bmp.inputs["Distance"].default_value = 0.06
    nt.links.new(mix_w.outputs["Result"], bmp.inputs["Height"])
    nt.links.new(bmp.outputs["Normal"], bsdf.inputs["Normal"])

    bsdf.inputs["Base Color"].default_value = color
    bsdf.inputs["Roughness"].default_value = 0.045
    bsdf.inputs["IOR"].default_value = 1.333
    bsdf.inputs["Coat Weight"].default_value = 0.90
    bsdf.inputs["Coat Roughness"].default_value = 0.02
    return mat


# =========================================================================
# Light Painter-Inspired Lighting & Atmospheric Depth Kit
# =========================================================================
def add_shaped_area_light(
    scene,
    name: str,
    loc,
    target_pt,
    energy: float,
    size: float,
    color=(1.0, 1.0, 1.0),
    spread_deg: float = 72.0,
    temperature: float = None,
    size_y: float = None,
):
    """Gridded softbox Area Light with controlled beam spread & optional Kelvin temperature."""
    ld = bpy.data.lights.new(name=name, type="AREA")
    ld.energy = energy
    ld.normalize = True
    ld.spread = math.radians(spread_deg)
    if size_y is not None:
        ld.shape = "RECTANGLE"
        ld.size = size
        ld.size_y = size_y
    else:
        ld.shape = "SQUARE"
        ld.size = size
    if temperature is not None:
        ld.use_temperature = True
        ld.temperature = temperature
        ld.color = (1.0, 1.0, 1.0)
    else:
        ld.color = color
    lo = bpy.data.objects.new(name, ld)
    scene.collection.objects.link(lo)
    lo.location = loc
    lo.rotation_euler = (Vector(target_pt) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    return lo


def add_gobo_spot(
    scene,
    name: str,
    loc,
    target_pt,
    energy: float,
    spot_deg: float = 62.0,
    blend: float = 0.45,
    color=(1.0, 1.0, 1.0),
    temperature: float = None,
    radius: float = 0.14,
    gobo_type: str = "NOISE",
    gobo_scale: float = 4.2,
    gobo_from=(0.34, 0.72),
    gobo_min: float = 0.14,
):
    """Light Painter-style Cycles Procedural Light Gobo spotlight
    (dappled canopy leaves, skylight grating, water caustics, window blinds)."""
    ld = bpy.data.lights.new(name=name, type="SPOT")
    ld.energy = energy
    ld.spot_size = math.radians(spot_deg)
    ld.spot_blend = blend
    ld.shadow_soft_size = radius
    ld.normalize = True
    if temperature is not None:
        ld.use_temperature = True
        ld.temperature = temperature
        ld.color = (1.0, 1.0, 1.0)
    else:
        ld.color = color

    # Cycles procedural gobo node chain (Blender 5.x: ShaderNodeNewGeometry.Incoming)
    ld.use_nodes = True
    nt = ld.node_tree
    out = next((n for n in nt.nodes if n.type == "OUTPUT_LIGHT"), None)
    em = next((n for n in nt.nodes if n.type == "EMISSION"), None)
    if out and em:
        geo = nt.nodes.new("ShaderNodeNewGeometry")
        mp = nt.nodes.new("ShaderNodeMapping")
        mp.inputs["Scale"].default_value = (1.8, 1.8, 1.8)
        nt.links.new(geo.outputs["Incoming"], mp.inputs["Vector"])

        if gobo_type == "VORONOI":
            tex = nt.nodes.new("ShaderNodeTexVoronoi")
            tex.inputs["Scale"].default_value = gobo_scale
            src_sock = tex.outputs["Distance"]
        elif gobo_type == "WAVE":
            tex = nt.nodes.new("ShaderNodeTexWave")
            tex.wave_type = "BANDS"
            tex.bands_direction = "X"
            tex.inputs["Scale"].default_value = gobo_scale
            tex.inputs["Distortion"].default_value = 0.6
            src_sock = tex.outputs["Fac"]
        else:
            tex = nt.nodes.new("ShaderNodeTexNoise")
            tex.inputs["Scale"].default_value = gobo_scale
            tex.inputs["Detail"].default_value = 6.0
            tex.inputs["Roughness"].default_value = 0.58
            src_sock = tex.outputs["Fac"]

        nt.links.new(mp.outputs["Vector"], tex.inputs["Vector"])
        mr = nt.nodes.new("ShaderNodeMapRange")
        mr.inputs["From Min"].default_value = gobo_from[0]
        mr.inputs["From Max"].default_value = gobo_from[1]
        mr.inputs["To Min"].default_value = gobo_min
        mr.inputs["To Max"].default_value = 1.0
        nt.links.new(src_sock, mr.inputs["Value"])
        nt.links.new(mr.outputs["Result"], em.inputs["Strength"])

    lo = bpy.data.objects.new(name, ld)
    scene.collection.objects.link(lo)
    lo.location = loc
    lo.rotation_euler = (Vector(target_pt) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    return lo


def add_volumetric_haze_box(
    scene,
    name: str,
    location,
    size,
    density: float = 0.0045,
    color=(0.78, 0.86, 1.0, 1.0),
    anisotropy: float = 0.52,
    collection=None,
):
    """Bounded atmospheric Volume Scatter cube placed behind/around focal zone for light shafts."""
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=location)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)

    mat = bpy.data.materials.new(name=f"{name}_VolMat")
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    vs = nt.nodes.new("ShaderNodeVolumeScatter")
    vs.inputs["Color"].default_value = color
    vs.inputs["Density"].default_value = density
    vs.inputs["Anisotropy"].default_value = anisotropy
    nt.links.new(vs.outputs["Volume"], out.inputs["Volume"])
    obj.data.materials.append(mat)
    # Keep volume from casting dark shadow over the rest of the room
    obj.visible_shadow = False

    for col in list(obj.users_collection):
        col.objects.unlink(obj)
    if collection is not None:
        collection.objects.link(obj)
    else:
        scene.collection.objects.link(obj)
    return obj


# =========================================================================
# Blender 5.2 Cycles Quality, Cinema DoF & Fog Glow Compositor
# =========================================================================
def apply_cycles_quality(scene, samples: int = 128):
    """Adaptive high-sample OptiX Cycles + AgX Medium High Contrast."""
    scene.render.engine = "CYCLES"
    scene.cycles.samples = samples
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.adaptive_threshold = 0.018
    scene.cycles.use_denoising = True
    scene.cycles.pixel_filter_type = "BLACKMAN_HARRIS"
    scene.cycles.filter_width = 1.05
    scene.cycles.max_bounces = 8
    scene.cycles.diffuse_bounces = 4
    scene.cycles.glossy_bounces = 4
    scene.cycles.transmission_bounces = 6
    scene.cycles.volume_bounces = 1
    scene.cycles.sample_clamp_indirect = 8.0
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


def apply_cinema_dof(cam_obj, focus_distance: float = 18.2, fstop: float = 7.1):
    """Subtle optical cinema lens DoF focused on the gameplay plane (gently softens far backdrops)."""
    cam_obj.data.dof.use_dof = True
    cam_obj.data.dof.focus_distance = focus_distance
    cam_obj.data.dof.aperture_fstop = fstop


def setup_fog_glow_compositor(scene, threshold: float = 1.25, strength: float = 0.28, size: float = 0.68):
    """Configure Blender 5.2 CompositorNodeTree with high-quality Fog Glow glare.
    Toggle `scene.render.use_compositing = True` for opaque base passes and `False`
    for transparent mid/fg holdout passes so alpha edges remain razor clean."""
    nt = bpy.data.node_groups.new("ArenaFogGlowComp", "CompositorNodeTree")
    nt.interface.new_socket(name="Image", in_out="OUTPUT", socket_type="NodeSocketColor")
    scene.compositing_node_group = nt

    rl = nt.nodes.new("CompositorNodeRLayers")
    glare = nt.nodes.new("CompositorNodeGlare")
    glare.inputs["Type"].default_value = "Fog Glow"
    glare.inputs["Quality"].default_value = "High"
    glare.inputs["Threshold"].default_value = threshold
    glare.inputs["Strength"].default_value = strength
    glare.inputs["Size"].default_value = size

    go = nt.nodes.new("NodeGroupOutput")
    nt.links.new(rl.outputs["Image"], glare.inputs["Image"])
    nt.links.new(glare.outputs["Image"], go.inputs["Image"])
    scene.render.use_compositing = True
    return nt
