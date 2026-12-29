"""Inspect the actual 60 Hz pixels and post-solver joint trajectories."""
import cv2
import json
import numpy as np
from pathlib import Path
import sys

cv2.setNumThreads(1)
selected = dict(nest=[45,48,51,55,60,61,62,63,64,65,66,67,68,69,70,71,120,135,145,160,170,179,0,25],
                swat=list(range(0,72,3)))


def review(key):
    folder = Path('clip-'+key)
    data = json.loads((folder/'metrics.json').read_text())
    seq = np.array([v['points'] for v in data])
    n = len(data)
    ids = selected.get(key,np.linspace(0,n-1,24)/2.5)
    crops = []
    longest = streak = 0
    last = None
    for i in range(n):
        im = cv2.imread(str(folder/f'{i}.png'))
        assert im is not None
        streak = streak+1 if np.array_equal(last,im) else 1
        longest = max(longest,streak)
        last = im
    for f in ids:
        i = min(n-1,round(f*2.5))
        im = cv2.imread(str(folder/f'{i}.png'))
        x = int(320+seq[i,1,0]*2) if key=='nest' else 320
        tile = cv2.resize(im[40:352,x-175:x+175],(262,234),interpolation=cv2.INTER_AREA)
        cv2.putText(tile,str(int(i*.4)),(5,20),0,.55,(85,40,86),1)
        crops.append(tile)
    cv2.imwrite(key+'-review.png',np.vstack([np.hstack(crops[k:k+6]) for k in range(0,len(crops),6)]))
    depth = [(d,i,part) for i,v in enumerate(data) for part,d in v['depths'].items()]
    summary = dict(count=n,repeat=longest,contact=max(depth,default=None))
    print(key,n,'repeat',longest,'depth',max(depth,default=None))
    if key!='nest':
        # Compare each solved sleeve direction to the optical axis. Inspect
        # oblique cuffs too, including those partly hidden by the cheek.
        front,fist = np.moveaxis(np.array([v['cuffs'] for v in data]),2,0)
        exposed = np.where(fist<.9,front,-1)
        summary['openPeak'] = float(exposed.max())
        ids = np.argwhere(exposed>.72)
        if len(ids):
            grid = np.full(((len(ids)+15)//16*84,16*76,3),244,np.uint8)
            for j,(i,hand) in enumerate(ids):
                x,z,_ = seq[i,2+hand]
                u,v = round(320+2*x),round(268-2*z)
                a,b = (j//16)*84,(j%16)*76
                tile = cv2.imread(str(folder/f'{i}.png'))[v-35:v+35,u-35:u+35]
                grid[a:a+70,b:b+70] = tile
                cv2.putText(grid,f"{i} {'LR'[hand]}",(b,a+81),0,.38,(80,35,85),1)
            cv2.imwrite(key+'-cuffs.png',grid)
        # A near-axial view (within 20 degrees) must have a rounded fist.
        assert exposed.max()<np.cos(np.radians(20)),(key,np.unravel_index(exposed.argmax(),exposed.shape))
        print('max open cuff',round(exposed.max(),3),'oblique crops',len(ids))
    if key=='nest':
        t = np.arange(n)*.4
        gaps = np.diff(seq[(t>=60)&(t<=71),4:6,0],axis=1)
        slip = [np.ptp(seq[(t>=a)&(t<=b),4+s,0]) for s,a,b in
                [(0,0,31),(1,0,33),(0,38,55),(1,56,64),(0,66,69),(1,73,81)]]
        print('gap min',np.abs(gaps).min(),'slip',np.round(slip,2),'tail',seq[-1,6])
        assert max(slip)<=2.5 and np.min(np.abs(gaps))>=14 and seq[-1,6,1]<0
        summary.update(gap=float(np.abs(gaps).min()),slip=list(map(float,slip)))
    if key=='swat':
        assert n==180
        # After the solver, distinguish two outward pushes from one long hold.
        hand = seq[:,3,0]
        assert hand[55]<hand[72]-5 and hand[88]<hand[72]-5
        print('tail left',seq[:,6,0].min(),'palm path',seq[20:140:5,3,:2].round(1))
    assert longest<6
    (folder/'summary.json').write_text(json.dumps(summary))


for key in sys.argv[1:]:
    review(key)
