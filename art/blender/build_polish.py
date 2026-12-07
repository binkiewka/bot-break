"""Original animated depot machinery; uses the existing bot studio/material pipeline.
Run Blender -b --python art/blender/build_polish.py, then python3 art/blender/pack_polish.py.
"""
import os, math, json, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy
from build_bots import clear_scene, setup_studio, make_mat, add_box, add_cyl, add_sphere, enable_optix_gpu
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '../..'))
OUT = os.path.join(ROOT, 'art/blender/tmp/polish')
os.makedirs(OUT, exist_ok=True)

def studio():
    clear_scene()
    s = bpy.context.scene
    setup_studio(s, cam_pos=(0.4,-7,2.5), target=(0,0,0.9), lens=68)
    s.render.resolution_x = s.render.resolution_y = 256
    s.cycles.samples = 32
    return s

def save_frames(s, name, animate, count=12):
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, 'art/blender/blend', name+'.blend'))
    for i in range(count):
        animate(i/count*math.tau)
        s.render.filepath = os.path.join(OUT, f'{name}_{i:02}.png')
        bpy.ops.render.render(write_still=True)

s=studio()
steel=make_mat('Brushed graphite',(0.065,0.09,0.12,1), metallic=.8, roughness=.28)
rim=make_mat('Machined aluminum',(.38,.45,.49,1), metallic=.9, roughness=.23)
black=make_mat('Vent recess',(.008,.016,.023,1), roughness=.6)
amber=make_mat('Safety enamel',(.95,.32,.035,1), metallic=.15, roughness=.28)
add_box('Mount',(2.05,.26,2.05),(0,.12,.95),steel,bevel=.10)
add_cyl('Recess',.88,.10,(0,-.07,.95),(math.pi/2,0,0),black,segments=64)
add_cyl('Rim',.9,.08,(0,-.1,.95),(math.pi/2,0,0),rim,segments=64)
add_cyl('Dark inner',.79,.09,(0,-.16,.95),(math.pi/2,0,0),black,segments=64)
pivot=bpy.data.objects.new('Fan spindle',None); s.collection.objects.link(pivot); pivot.location=(0,-.23,.95)
for k in range(5):
    a=k*math.tau/5
    blade=add_box('Blade',(.30,.05,.57),(.38*math.sin(a),0,.38*math.cos(a)),rim,bevel=.07,parent=pivot,rot=(0,a+.3,0))
add_cyl('Hub',.19,.15,(0,-.29,.95),(math.pi/2,0,0),amber,segments=32)
for x in [-.85,.85]:
    for z in [.1,1.8]:
        add_cyl('Mount bolt',.045,.06,(x,-.06,z),(math.pi/2,0,0),rim,segments=12)
for x in [-.48,-.24,0,.24,.48]:
    add_box('Safety grille',(.022,.04,1.52),(x,-.38,.95),steel,bevel=.008)
save_frames(s,'depot_fan',lambda a:setattr(pivot,'rotation_euler',(0,a/5,0)))

s=studio()
steel=make_mat('Beacon base',(.075,.10,.13,1),metallic=.85,roughness=.24)
chrome=make_mat('Beacon chrome',(.42,.48,.52,1),metallic=.95,roughness=.20)
lens=make_mat('Amber polycarbonate',(.95,.18,.012,1),roughness=.18,coat_weight=.4,emission_color=(1,.15,.008,1),emission_strength=.8)
add_cyl('Wall mount',.64,.20,(0,0,.28),(0,0,0),steel,segments=48)
add_cyl('Chrome skirt',.57,.15,(0,0,.43),(0,0,0),chrome,segments=48)
add_sphere('Lens',.52,(0,0,.76),(1,1,1.15),lens)
rotor=bpy.data.objects.new('Rotating reflector',None); s.collection.objects.link(rotor); rotor.location=(0,0,.78)
add_box('Reflector',(.16,.72,.44),(0,0,0),chrome,bevel=.06,parent=rotor)
for x in [-.44,.44]:
    add_box('Guard',(.035,.07,.9),(x,-.08,.79),steel,bevel=.01)
bs=lens.node_tree.nodes.get('Principled BSDF')
def spin(a):
    rotor.rotation_euler.z=a
    bs.inputs['Emission Strength'].default_value=1.1+.8*max(0,math.cos(a))
save_frames(s,'depot_beacon',spin)

# Re-render the actual cast, not AI lookalikes, for employee-card portraits.
for bot in ['runner','cleaner','depot_cat']:
    bpy.ops.wm.open_mainfile(filepath=os.path.join(ROOT,'art/blender/blend',bot+'_bot.blend'))
    s=bpy.context.scene
    enable_optix_gpu(s); s.cycles.samples=48
    s.render.resolution_x=s.render.resolution_y=384
    s.render.filepath=os.path.join(ROOT,'web/public/assets',bot+'_portrait.png')
    bpy.ops.render.render(write_still=True)
print('POLISH_ASSETS_RENDERED')
