"""Secondary-motion travel cycle; original recall frames remain byte-exact in their cells."""
import bpy, os, sys, math
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from build_bots import enable_optix_gpu
ROOT=os.path.abspath(os.path.join(os.path.dirname(__file__),'../..'))
OUT=os.path.join(ROOT,'art/blender/tmp/polish')
os.makedirs(OUT,exist_ok=True)
bpy.ops.wm.open_mainfile(filepath=os.path.join(ROOT,'art/blender/blend/runner_bot.blend'))
s=bpy.context.scene; enable_optix_gpu(s); s.cycles.samples=48
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT,'art/blender/blend/runner_expressive.blend'))
body=bpy.data.objects['BodyPivot']; arms=bpy.data.objects['ArmsPivot']; ant=bpy.data.objects['AntPivot']
for i in range(12):
    a=i/12*math.tau
    # Suspension compresses as wheels turn; parcel lags the chassis, antenna overshoots.
    body.location.z=.72+.04*math.sin(a*2)
    body.rotation_euler.y=.055*math.sin(a)
    arms.rotation_euler.y=-.12+.10*math.sin(a-.7)
    ant.rotation_euler.y=.15*math.sin(a+.8)
    for k in range(2): bpy.data.objects[f'Wheel_{k}'].rotation_euler.y=a
    for name in ['EyeL','EyeR']: bpy.data.objects[name].scale.z=.18 if i==9 else 1
    s.render.filepath=os.path.join(OUT,f'runner_expressive_{i:02}.png')
    bpy.ops.render.render(write_still=True)
print('EXPRESSIVE_RUNNER_RENDERED')
