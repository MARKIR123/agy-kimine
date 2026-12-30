"""Generate private expression and cuff details from the approved native B9 cell.

Run locally with Pillow. The source image and output JSON stay untracked.
"""
import json
from pathlib import Path
from PIL import Image

app = Path(__file__).resolve().parents[2]
source = app.parent / 'art/source/actor-live/b9-cell.png'
target = app / 'src/renderer/actor/cry.local.json'
cell = Image.open(source).convert('RGB')
assert cell.size == (128, 144)
skin = (254, 234, 225)
blush = (247, 210, 204)
water = {(154, 232, 255), (199, 236, 246), (228, 246, 251)}

# Each interval is in native pixels, inclusive. Only the expression and
# folded hands/cuffs are stamped. Hair, ears, clothes and pose stay live.
rows = [(54, 74)] * 3 + [(46, 84)] * 12 + [(48, 81)] * 4 + [
    (49, 79), (49, 79), (50, 78), (51, 77), (53, 76)]
hands = [(53, 74)] * 3 + [(50, 77)] * 3 + [(47, 81)] * 5 + [
    (44, 84)] * 9 + [(47, 81)] * 2 + [(49, 78), (53, 76)]
hands[10] = (47, 82)
layers = dict(face=[], cuffs=[], mouth=[], tears=[], highlights=[])
# The feet stay planted. Preserve the lighter stocking trim of the B9 pose.
for y in range(127, 133):
    for x in range(51, 63):
        rgb = cell.getpixel((x, y))
        if rgb in (skin, (253, 250, 255)):
            layers['highlights'].append([x, y, *rgb])
for start, spans in [(58, rows), (82, hands)]:
    for y, (left, right) in enumerate(spans, start):
        for x in range(left, right + 1):
            rgb = cell.getpixel((x, y))
            part = 'face' if y < 82 else 'cuffs'
            if y >= 70 and y <= 77 and rgb in water:
                layers['tears'].append([x, y, *rgb])
                rgb = skin
            if 70 <= y <= 76 and rgb == blush:
                rgb = skin
            if 74 <= y <= 77 and 59 <= x <= 69 and rgb != skin:
                layers['mouth'].append([x, y, *rgb])
                rgb = skin
            if rgb == skin:
                for u, v in [(55, 73), (74, 72)]:
                    if abs(x-u) <= 2 and y in (v, v+1):
                        rgb = (251, 222, 216) if abs(x-u)<2 else (253, 227, 221)
            layers[part].append([x, y, *rgb])
target.write_text(json.dumps(layers, separators=(',', ':')), encoding='utf-8')
print(target, {key:len(pixels) for key,pixels in layers.items()})
