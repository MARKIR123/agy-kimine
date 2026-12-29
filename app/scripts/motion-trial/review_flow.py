"""Metrics use renderer output; separate skeletal points from raster placement."""
import json
import itertools
import sys
from pathlib import Path

import cv2
import numpy as np

from compare import image,load
from vision import video
from scipy.spatial.transform import Rotation


def read(file):
    return json.loads(Path(file+'.json').read_text())


def stamp(background,im,x,y):
    h,w = im.shape[:2]
    l,r = max(0,-x),min(w,background.shape[1]-x)
    a,b = max(0,-y),min(h,background.shape[0]-y)
    if r<=l or b<=a:
        return
    cut = im[a:b,l:r]
    np.copyto(background[y+a:y+b,x+l:x+r],cut[:,:,:3],where=cut[:,:,3:]!=0)


def composite(rate,up=1,grid=False):
    box = cv2.imread('basket.png',-1)
    def scale(im):
        return cv2.resize(im,None,fx=up,fy=up,interpolation=cv2.INTER_NEAREST)
    for i,row in enumerate(load('take2-'+str(rate))):
        a = cv2.imread(f'take2-{rate}/{i}.png',-1)
        bg = np.full((180*up,320*up,3),[239,245,247],np.uint8)
        pos = np.array(row['pos'])
        x,y,b,c = (np.rint(pos)*up if grid else np.rint(pos*up)).astype(int)
        stamp(bg,scale(box),b,c)
        stamp(bg,scale(a),x,y)
        yield bg


def strip():
    ref = list(composite(24))
    for j,indices in enumerate([[0,12,23,30,40,48,55,61,66,70,75,80],
                               [81,83,85,87,89,91,93,95,98,102,106,110],
                               [113,116,119,122,125,128,131,134,137,140,146,168]]):
        crops = []
        for i in indices:
            x = round(load('take2-24')[i]['pos'][0])+112
            im = ref[i][24:174,x-81:x+81].copy()
            cv2.putText(im,str(i),(4,18),cv2.FONT_HERSHEY_SIMPLEX,.45,(100,80,86))
            crops.append(im)
        out = np.vstack([np.hstack(crops[k:k+4]) for k in range(0,12,4)])
        cv2.imwrite(f'flow{j}.png',cv2.resize(out,None,fx=2,fy=2,interpolation=cv2.INTER_NEAREST))


def longest(frames):
    equal = [np.array_equal(a,b) for a,b in zip(frames,frames[1:])]
    return 1+max([0]+[len(list(g)) for same,g in itertools.groupby(equal) if same])


def metrics(rate):
    m = load(f'take2-{rate}')
    ms = np.array([q['ms'] for q in m])
    depth = np.array([max([0]+list(q['depths'].values())) for q in m])
    raw = [cv2.imread(f'take2-{rate}/{i}.png',-1) for i in range(len(m))]
    ref = list(composite(rate))
    # Static shoe region during the first second, in the local tile.
    def edge(im):
        a = im[:,:,3]
        return (a>cv2.erode(a,np.ones((3,3),np.uint8)))[170:187,94:130]
    edges = [edge(q) for q in raw[:rate]]
    flicker = np.array([np.sum(a!=b) for a,b in zip(edges,edges[1:])])
    print('rate',rate,'ms avg/p95/s',np.round([ms.mean(),np.percentile(ms,95),ms.sum()/7.5],3),
          'equal max local/combined',longest(raw),longest(ref),
          'edge mean/max',round(flicker.mean(),2),max(flicker),
          'collisions',sum(depth>1),depth.max().round(2),depth.argmax())
    points = np.array([row['points'] for row in m])
    times = np.arange(len(m))*24/rate
    assert len(m)==round(rate*7.5)
    assert longest(ref)<6
    spans = [(0,0,31),(1,0,33),(0,38,55),(1,56,64),(0,66,69),(1,73,81)]
    slip = max(np.ptp(points[(times>=a)&(times<=b),s+6,0]) for s,a,b in spans)
    print('max slip',slip)
    assert slip <= 2.5
    if rate!=24:
        return
    for name in ['fit','take2']:
        angles = np.array([v['xyz'] for v in read(name)['frames']])
        velocity = []
        for a in angles.transpose(1,0,2):
            q = Rotation.from_euler('xyz',a,degrees=True)
            velocity.append(np.rad2deg((q[1:]*q[:-1].inv()).magnitude()).max())
        print(name,'peak speeds',np.round(velocity,2))
        if name=='take2':
            assert np.all(np.array(velocity)<=[0,8,8,8,11,13,11,13,11,13,11,13])
    def acceleration(x):
        return np.percentile(np.linalg.norm(np.diff(x,2,axis=0),axis=2),95,axis=0)
    def diff(seq,i):
        return np.abs(seq[i].astype(float)-seq[i-1]).mean()
    old = [image('fit',i) for i in range(144)]
    print('same old',longest(old),'settle',longest(old[123:]))
    print('new',acceleration(points).round(2),'old',acceleration(np.load('landmarks.npy')[:,:,1:]).round(2))
    print('slip',[(a,b,np.ptp(points[a:b+1,s+6,0]).round(2)) for s,a,b in spans])
    print('video acceleration',acceleration(np.load('tracks.npz')['targets']/2.043).round(2))
    print('eyes hand feet',points[[111,114,119,124,130,136,144,170]][:,[0,2,3],:].round(1).reshape(-1,6))
    print('cross',points[81:98,6:,:].reshape(-1,4).round(1))
    for seq in [old,ref]:
        print('diff',np.round([diff(seq,i) for i in range(79,91)],2),'rest',
              np.mean([diff(seq,i) for i in range(len(seq)-20,len(seq))]))
    print('collisions max',sorted(m[depth.argmax()]['depths'].items(),key=lambda p:-p[1])[:3])


if __name__=='__main__':
    strip()
    for rate in sys.argv[1:] or ['16','24','30','60']:
        metrics(int(rate))
