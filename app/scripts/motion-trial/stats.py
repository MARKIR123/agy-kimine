"""Recalculate scores from post-solver projection and visible actor pixels."""
import json
from pathlib import Path
import numpy as np

from compare import iou, load
from vision import frames


def collect():
    found = {}
    for kind in ('hand','body','full','fit'):
        data = load(kind)
        scores = iou(kind)
        depths = np.array([max([0]+list(r['depths'].values())) for r in data])
        worst = int(depths.argmax())
        pair = max(data[worst]['depths'],key=data[worst]['depths'].get)
        shoes = np.array([r['feet'] for r in data])
        slip = []
        for j in range(2):
            y = shoes[:50 if kind=='hand' else 82,j,1]
            contact = y>=161.5
            starts = np.where(np.diff(np.r_[False,contact,False]))[0].reshape(-1,2)
            for a,b in starts:
                if b-a<3:
                    continue
                x = shoes[a:b,j,0]
                slip.append(('LR'[j],int(a),int(b-1),round(float(np.ptp(x)),2)))
        found[kind] = dict(iou=scores.tolist(),mean=float(scores.mean()),
            count=int(sum(depths>.001)),large=int(sum(depths>1)),peak=float(depths[worst]),
            frame=worst,pair=pair,slip=slip)
        print(kind,{k:v for k,v in found[kind].items() if k!='iou'})
    Path('scores.json').write_text(json.dumps(found))
    table = ['|帧|时间（秒）|手写|直接 12 骨|直接 35 骨|贴合|','|---:|---:|---:|---:|---:|---:|']
    for i in frames:
        pct = '|'.join(f"{100*d['iou'][i]:.1f}" for d in found.values())
        table.append(f'|{i}|{i/24:.3f}|{pct}|')
    Path('scores.md').write_text('\n'.join(table),encoding='utf8')


if __name__=='__main__':
    collect()
