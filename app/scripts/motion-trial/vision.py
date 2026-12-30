"""Offline matte, actor calibration and sparse tracks. Run in the trial directory."""
from pathlib import Path
import base64
import json
import zlib

import cv2
import numpy as np
from scipy.spatial.transform import Rotation

cv2.setNumThreads(1)
app = Path(__file__).resolve().parents[2]
out = app.parent / 'art/source/actor-live'
actor = json.loads((app / 'src/renderer/actor/actor.json').read_text())
rig = json.loads(Path('body/roundtrip.json').read_text())
names = rig['names']
parents = rig['parents']
heads = np.array(rig['heads']) / actor['px']
bind = np.array(rig['expected'][0])
start = Rotation.from_matrix(bind).as_euler('xyz', degrees=True)
v = np.frombuffer(zlib.decompress(base64.b64decode(actor['blob'])), np.uint8,
                  count=actor['nv'] * 24).reshape(-1, 24)
pts = v[:, :6].copy().view('<i2') * (1.2 / 32767 / actor['px'])
parts = v[:, 6] % 32
weights = v[:, 20:] / 255.
remap = []
for i, n in enumerate(actor['names']):
    while actor['names'][i] not in names:
        i = actor['parents'][i]
    remap.append(names.index(actor['names'][i]))
indices = np.array(remap)[v[:, 16:20]]
N = 144
frames = np.arange(N)


def fk(local):
    world, pos = [], []
    for i, p in enumerate(parents):
        world.append(local[i] if p < 0 else world[p] @ local[i])
        pos.append(heads[i] if p < 0 else pos[p] + world[p] @ (heads[i] - heads[p]))
    return np.array(world), np.array(pos)


def video():
    cap = cv2.VideoCapture(str(out.parent / 'sleep-ref/5-nest.mp4'))
    assert cap.get(cv2.CAP_PROP_FPS) == 24
    for _ in frames:
        ok, bgr = cap.read()
        assert ok
        yield bgr
    cap.release()


def matte(frame):
    b, g, r = cv2.split(frame.astype('int16'))
    cool = (b - r > 12) | (b - g > 17)
    zone = cv2.dilate(cool.astype('uint8'), np.ones((21,21), 'uint8'))
    dark = (r < 146) & (b > r - 12)
    mask = cv2.morphologyEx(((cool | dark) & zone).astype('uint8'),
                            cv2.MORPH_CLOSE, np.ones((7,7),'uint8'))
    contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    mask.fill(0)
    cv2.drawContours(mask, [c for c in contours if cv2.contourArea(c)>95], -1, 1, -1)
    return mask


def track(gray, a, b, xy):
    points = np.array(xy, np.float32)
    paths = [points]
    valid = [np.ones(len(points),bool)]
    step = 1 if a<b else -1
    for f in range(a,b,step):
        pair = gray[f], gray[f+step]
        opts = dict(winSize=(21,21),maxLevel=3)
        new, ok, err = cv2.calcOpticalFlowPyrLK(*pair, points, None, **opts)
        old, ok2, _ = cv2.calcOpticalFlowPyrLK(*pair[::-1], new, None, **opts)
        good = (np.linalg.norm(old-points,axis=1)<1.8) & (ok*ok2).ravel().astype(bool) & (err.ravel()<32)
        valid.append(valid[-1] & good)
        paths.append(new)
        points = new
    return np.array(paths), np.array(valid)


def prepare():
    bgr = np.stack(list(video()))
    gray = [cv2.cvtColor(f,cv2.COLOR_BGR2GRAY) for f in bgr]
    masks = np.stack([matte(f) for f in bgr])
    crops = []
    for im,m in zip(bgr,masks):
        x,y,w,h = cv2.boundingRect(m)
        img = np.full((320,320,3),255,np.uint8)
        yy,xx = np.where(m)
        img[yy-y+160-h//2,xx-x+160-w//2] = im[yy,xx]
        crops.append(img)
    np.save('crops.npy',np.stack(crops)[:,:,:,::-1])
    cv2.imwrite('cut.png',np.hstack([crops[i] for i in (0,47,87,123)]))
    guides = np.loadtxt('guides.txt')
    marks = np.stack([np.interp(frames,guides[:,0],q) for q in guides[:,1:].T],1)
    targets = marks[:,:12].reshape(N,6,2)
    for a,b in zip(guides[:-1,0].astype(int),guides[1:,0].astype(int)):
        fw,vf = track(gray,a,b,targets[a])
        bw,vb = track(gray,b,a,targets[b])
        mix = np.linspace(0,1,b-a+1)[:,None,None]
        flow = fw*(1-mix)+bw[::-1]*mix
        good = (vf & vb[::-1]) & (np.linalg.norm(targets[a:b+1]-flow,axis=-1)<9)
        targets[a:b+1] += 0.75*good[:,:,None]*(flow-targets[a:b+1])
    # Solve scale and origin from the standing silhouette and the model's actual extremities.
    R,H = fk(bind)
    sk = (((R[indices] @ (pts[:,None,:]-heads[indices])[...,None])[...,0]
           + H[indices])*weights[...,None]).sum(1)
    y,x = np.where(masks[0])
    scale = (np.ptp(y)+1) / np.ptp(sk[:,2])
    center = [targets[0,0,0],y.max()+scale*sk[:,2].min()]
    uv = sk[:,1:]*[scale,-scale]+center
    ok = np.isin(parts,[2,3,7,8,9,10,12,13,14,15,18]) & (sk[:,0]>8)
    ids = np.where(ok)[0]
    ids = ids[sk[ids,0].argsort()[::-1]]
    _,sub = np.unique((uv[ids]/6).astype(int),axis=0,return_index=True)
    ids = ids[sub]
    path,valid = track(gray,0,N-1,uv[ids])
    valid &= np.linalg.norm(path-uv[ids]-(targets[:,0:1]-targets[0,0]),axis=2)<92
    print('camera',center,scale,'tracks',valid.sum(1)[::12])
    np.savez('tracks.npz',targets=targets,bed=marks[:,-1],center=center,scale=scale,
             path=path,ids=ids,valid=valid,masks=masks)


if __name__ == '__main__':
    prepare()
