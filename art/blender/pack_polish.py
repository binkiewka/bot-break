"""Pack the deterministic Blender renders into two sub-2048 atlases."""
from pathlib import Path
from PIL import Image
import json
root=Path(__file__).resolve().parents[2]
for name in ['depot_fan','depot_beacon']:
    atlas=Image.new('RGBA',(1024,768))
    for i in range(12):
        frame=Image.open(root/f'art/blender/tmp/polish/{name}_{i:02}.png').convert('RGBA')
        assert frame.size==(256,256)
        atlas.paste(frame,((i%4)*256,(i//4)*256))
    atlas.save(root/f'web/public/assets/{name}_sheet.png',optimize=True)
    (root/f'web/public/assets/{name}_sheet.json').write_text(json.dumps({'frameWidth':256,'frameHeight':256,'cols':4,'rows':3,'count':12,'fps':12},indent=2)+'\n')
print('POLISH_ATLASES_PACKED')
