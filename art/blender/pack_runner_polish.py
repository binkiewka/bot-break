from PIL import Image
from pathlib import Path
import json
root=Path(__file__).resolve().parents[2]; assets=root/'web/public/assets'
atlas=Image.new('RGBA',(1920,1920))
for i in range(12):
    frame=Image.open(root/f'art/blender/tmp/polish/runner_expressive_{i:02}.png').convert('RGBA')
    atlas.paste(frame,((i%5)*384,(i//5)*384))
original=Image.open(assets/'runner_sheet.png')
for i in range(10):
    source=i+8; dest=i+12
    frame=original.crop(((source%5)*384,(source//5)*384,(source%5+1)*384,(source//5+1)*384))
    atlas.paste(frame,((dest%5)*384,(dest//5)*384))
atlas.save(assets/'runner_expressive_sheet.png', optimize=True)
meta={'frameWidth':384,'frameHeight':384,'cols':5,'rows':5,'animations':{'travel':{'start':0,'count':12,'fps':12,'loop':True},'recall':{'start':12,'count':10,'fps':14,'loop':False}}}
(assets/'runner_expressive_sheet.json').write_text(json.dumps(meta,indent=2)+'\n')
print('EXPRESSIVE_RUNNER_PACKED')
