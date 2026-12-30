"""Lossless sprite atlases with independent actor and basket placement."""
import base64
import json
from pathlib import Path

import cv2
import numpy as np
from PIL import Image,ImageDraw,ImageFont

from compare import image,load
from review_flow import composite
from vision import out,video


def atlas(seq,cols=6,rows=4,ext='png'):
    urls = []
    h,w = seq[0].shape[:2]
    count = cols*rows
    for i in range(0,len(seq),count):
        batch = seq[i:i+count]
        sheet = np.zeros(((len(batch)+cols-1)//cols*h,w*cols,seq[0].shape[2]),np.uint8)
        for k,img in enumerate(batch):
            x,y = k%cols*w,k//cols*h
            sheet[y:y+h,x:x+w] = img
        ok,raw = cv2.imencode('.'+ext,sheet, [cv2.IMWRITE_WEBP_QUALITY,96] if ext=='webp' else [])
        assert ok
        urls.append('data:image/'+ext+';base64,'+base64.b64encode(raw).decode('ascii'))
    return dict(urls=urls,w=w,h=h,count=count,cols=cols)


def player():
    assets = dict(video=atlas(list(video()),ext='webp'),
                  first=atlas([image('fit',i) for i in range(144)]),
                  hand=atlas([cv2.imread(f'take2-hand/{i}.png',-1) for i in range(120)]),
                  bed=atlas([cv2.imread('basket.png',-1)],1,1))
    for fps in [16,24,30,60]:
        seq = load('take2-'+str(fps))
        pos = np.array([v['pos'] for v in seq])
        ims = [cv2.imread(f'take2-{fps}/{i}.png',-1) for i in range(len(seq))]
        x,y,w,h = cv2.boundingRect(np.maximum.reduce([im[:,:,3] for im in ims]))
        pos[:,:2] += [x,y]
        assets[fps] = dict(atlas([im[y:y+h,x:x+w] for im in ims],8,6),pos=pos.round(5).tolist())
    file = out/'motion-trial-2.html'
    template = Path(__file__).with_name('flow-view.html').read_text(encoding='utf8')
    file.write_text(template.replace('__ASSETS__',json.dumps(assets,separators=(',',':'))),encoding='utf8')
    print(file,file.stat().st_size)


def sheet():
    font = ImageFont.truetype('C:/Windows/Fonts/msyh.ttc',21)
    title = ImageFont.truetype('C:/Windows/Fonts/msyhbd.ttc',32)
    ink = '#332851'
    page = Image.new('RGB',(2368,4520),'#eae6f2')
    draw = ImageDraw.Draw(page)
    draw.text((25,15),'氖猫  /  第 2 版动作时间表      ·      每秒 8 格',font=title,fill=ink)
    draw.text((1810,26),'24 fps     /     7.50 秒     /     帧号从 0 开始',font=font,fill=ink)
    for i,im in enumerate(composite(24,3)):
        tile = Image.fromarray(im[:,:,::-1])
        if not i%3:
            j = i//3
            x,y = 20+291*(j%8),83+197*(j//8)
            page.paste(tile.resize((286,161),Image.Resampling.LANCZOS),(x,y))
            draw.text((x+2,y+162),f'{i:03}    ·    {i/24:.3f} s',font=font,fill=ink)
        if 104<=i<152:
            j = i-104
            x,y = 20+388*(j%6),1760+343*(j//6)
            crop = tile.crop((222,57,792,516)).resize((380,306),Image.Resampling.NEAREST)
            page.paste(crop,(x,y))
            draw.text((x+4,y+307),f'{i:03}    ·    {i/24:.3f} s',font=font,fill=ink)
    draw.text((1210,1500),'第 114 帧坐实，右手先撑住垫子。第 136 帧脸颊落在手臂上。',font=font,fill=ink)
    draw.text((1210,1545),'第 139 帧继续下沉，第 144 帧轻轻回弹。',font=font,fill=ink)
    draw.text((25,1680),'慢看入睡  /  第 104–151 帧      ·      每帧一格',font=title,fill=ink)
    page.save(out/'motion-trial-2-sheet.png')
    page.thumbnail((890,1700))
    page.save('take2-sheet-small.png')


if __name__=='__main__':
    player()
    sheet()
