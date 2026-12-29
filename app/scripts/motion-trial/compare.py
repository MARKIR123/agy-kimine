"""Read the actual live renderer's ID-masked output, independent of the fitter."""
import json
from pathlib import Path

import cv2
import numpy as np

from vision import frames, video


def load(kind):
    return json.loads(Path(kind+'/metrics.json').read_text())


def image(kind,i):
    f = cv2.imread(f'{kind}/png{i}.png',cv2.IMREAD_UNCHANGED)
    return np.where(f[:,:,3:] > 0,f[:,:,:3],np.array([239,245,247],np.uint8))


def iou(kind):
    masks = np.load('tracks.npz')['masks'].astype(bool)
    rows = []
    for i,m in enumerate(masks):
        a = cv2.imread(f'{kind}/alpha{i}.png',-1)[:,:,3]>0
        a = a.repeat(2,0).repeat(2,1)
        rows.append((m & a).sum() / (m | a).sum())
    return np.array(rows)


def sample(kinds,at,filename,scale=1):
    ref = [cv2.resize(f,(320,180),interpolation=cv2.INTER_AREA) for f in video()]
    rows = []
    for k in ['video']+kinds:
        row = []
        for i in at:
            a = ref[i] if k=='video' else image(k,i)
            cv2.putText(a,f'{k}  {i}',(6,14),cv2.FONT_HERSHEY_SIMPLEX,.4,(90,60,70),1,cv2.LINE_AA)
            row.append(a)
        rows.append(np.hstack(row))
    cv2.imwrite(filename,cv2.resize(np.vstack(rows),None,fx=scale,fy=scale,interpolation=cv2.INTER_NEAREST))


if __name__=='__main__':
    import sys
    kinds = sys.argv[1:]
    for k in kinds:
        a = iou(k)
        print(k,a.mean(),a.min(),a.argmax(),a.argmin())
    sample(kinds,[0,48,72,89,115,132],'-'.join(kinds)+'-comparison.png')
