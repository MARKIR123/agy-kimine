"""Build a self-contained silent player and an eight-samples-per-second contact sheet."""
import base64
import json
from pathlib import Path
from time import monotonic

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

from compare import image
from vision import frames, video, out

labels = ['原视频','手写版','直接 12 骨','贴合清理']
folder = out / 'motion-trial'
font = ImageFont.truetype('C:/Windows/Fonts/msyh.ttc',20)
small = ImageFont.truetype('C:/Windows/Fonts/msyh.ttc',16)


def player(all_frames):
    urls = []
    for i,sequence in enumerate(all_frames):
        group = []
        for sec in range(6):
            block = sequence[sec*24:sec*24+24]
            sheet = np.vstack([np.hstack(block[k:k+6]) for k in range(0,24,6)])
            ext = '.webp' if i==0 else '.png'
            ok,raw = cv2.imencode(ext,sheet,[cv2.IMWRITE_WEBP_QUALITY,96] if i==0 else [])
            assert ok
            group.append('data:image/'+ext[1:]+';base64,'+base64.b64encode(raw).decode('ascii'))
        urls.append(group)
    html = Path(__file__).with_name('viewer.html').read_text(encoding='utf8')
    folder.with_suffix('.html').write_text(html.replace('__SHEETS__',json.dumps(urls)),encoding='utf8')


def contact_sheet(all_frames):
    width,height = 288,162
    dx,dy = width+3,height+3
    pitch = 4*dy+54
    page = Image.new('RGB',(118+dx*8+14,pitch*6+10),'#231e32')
    ctx = ImageDraw.Draw(page)
    for sec in range(6):
        y = 8+sec*pitch
        ctx.text((18,y+6),str(sec)+' 秒',font=font,fill='#e4d5ff')
        for row,label in enumerate(labels):
            top = y+38+row*dy
            ctx.text((15,top+height//2-14),label,font=font,fill='#e4d5ff' if row==3 else '#faf6fe')
            for j in range(8):
                i = sec*24+3*j
                left = 118+j*dx
                if not row:
                    ctx.text((left+5,y+9),f'{i/24:.3f} s    /    {i:03} 帧',font=small,fill='#cec7dc')
                im = Image.fromarray(all_frames[row][i][:,:,::-1])
                page.paste(im.resize((width,height),Image.Resampling.LANCZOS if not row else Image.Resampling.NEAREST),
                           (left,top))
    page.save(out/'motion-trial-sheet.png')


if __name__=='__main__':
    then = monotonic()
    rows = [list(video())]+[[image(k,i) for i in frames] for k in ('hand','body','fit','full')]
    player(rows)
    contact_sheet(rows)
    print('packaged in',monotonic()-then,'s')
