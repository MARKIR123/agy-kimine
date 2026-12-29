"""Bundle local video and 60 Hz renders. No video data goes in the motion JSON."""
import json
import math
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

from clips import reference, folder, out, check, curve, swat_sync
from package_flow import atlas

labels = dict(grab='抓窝沿',step='换脚',release='松手',enter='进窝',sit='坐稳',brace='撑起',
              land='落下',ear='动耳',tail='摆尾',lift='抬手',push='推手',look='看人',
              blink='眨眼',stretch='伸懒腰',yawn='哈欠',relax='放松',glare='眯眼',
              sulk='鼓腮',turn='扭头',tuck='缩肩',roll='翻身')
items = [
    ('nest','入窝','5-nest','保留第二版的节奏，左侧原片按对应动作时刻同步。'),
    ('swat','赶人','1-swat','剪掉开头的等待，动耳、摆尾后连推两次，落手后慢慢放松。左侧按关键动作时刻同步。'),
    ('wake','自然醒','4-wake','趴着看一会儿，眨两次眼，再起身伸懒腰、打哈欠。'),
    ('grumpy','起床气','3-grumpy','用侧脸露出一只眯起的眼睛，撑起坐稳，鼓腮扭头。'),
    ('roll-side-curl','侧睡 → 蜷睡','2-roll','沿用侧睡开头和翻身节奏，收势改接入窝后的蜷睡。'),
    ('roll-curl-prone','蜷睡 → 趴睡','2-roll','按相同的重心变化另编，改成向前趴下。'),
    ('roll-prone-side','趴睡 → 侧睡','2-roll','按相同的重心变化另编，改成侧躺。')]


def sheet(title,key,frames):
    font = ImageFont.truetype('C:/Windows/Fonts/msyh.ttc',19)
    bold = ImageFont.truetype('C:/Windows/Fonts/msyhbd.ttc',29)
    n = math.ceil(len(frames)/60)
    page = Image.new('RGB',(2632,80+219*n),'#eee9f5')
    draw = ImageDraw.Draw(page)
    ink = '#312846'
    draw.text((20,14),'氖猫   /   '+title,font=bold,fill=ink)
    draw.text((1940,22),'每秒 8 格     ·     标注时间和 60 fps 帧号     ·     从第 0 帧起',font=font,fill=ink)
    for j in range(math.ceil(len(frames)/7.5)):
        i = round(j*7.5)
        x,y = 16+325*(j%8),70+219*(j//8)
        page.paste(Image.fromarray(frames[i][:,:,::-1]).resize((320,180),Image.Resampling.NEAREST),(x,y))
        draw.text((x+2,y+182),f'{i/60:.3f} s    ·    {i:03}',font=font,fill=ink)
    page.save(out/f'motion-clips-{key}.png')


def pack():
    clips,sources = [],{}
    for key,title,source,note in items:
        clip = json.loads((folder/(key+'.json')).read_text())
        check(clip)
        if source not in sources:
            video = reference(source)
            sources[source] = atlas([cv2.resize(im,(480,270),interpolation=cv2.INTER_AREA)
                                     for im in video],ext='webp')
        n = round(len(clip['frames'])*2.5)
        clock = np.arange(n)*.4
        if key=='nest':
            points = [d['source'] for d in json.loads(Path('take2.json').read_text())['frames']]
            clock = np.interp(clock,np.arange(len(points)),points)
        elif key=='swat':
            clock = curve(clock,*swat_sync)
        elif source=='2-roll':
            clock += 24
            note += '左侧为原片第 24–95 帧。'
        times = np.minimum(np.floor(clock+1e-6).astype(int),len(video)-1)
        frames = [cv2.imread(f'clip-{key}/{i}.png') for i in range(n)]
        sheet(title,key,frames)
        # Trim only pixels which remain background for the entire clip.
        mask = np.zeros((360,640),np.uint8)
        for im in frames:
            mask |= np.any(im!=im[0,0],axis=2).astype(np.uint8)
        x,y,w,h = cv2.boundingRect(mask)
        cropped = [im[y:y+h,x:x+w] for im in frames]
        clips.append(dict(title=title,note=note,source=source,events=clip['events'],
                          map=times.tolist(),sheet=dict(atlas(cropped,6,5),x=x,y=y)))
    template = Path(__file__).with_name('clip-view.html').read_text(encoding='utf8')
    bundle = json.dumps(dict(labels=labels,clips=clips,sources=sources),separators=(',',':'),ensure_ascii=False)
    file = out/'motion-clips.html'
    file.write_text(template.replace('__ASSETS__',bundle),encoding='utf8')
    print(file,file.stat().st_size)


if __name__=='__main__':
    pack()
