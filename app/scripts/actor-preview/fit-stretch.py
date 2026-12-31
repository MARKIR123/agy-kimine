"""Retarget the approved poses of stretch-v2-a.mp4 at 24 fps (NumPy + SciPy).

The video starts moving at f004. Map f036..068 to f036..055 and
f069..102 to f056..089. Keep the pose controls in native dots and
degrees so adjusting a cheek, elbow or shoulder does not stretch a limb.
"""
import json
from pathlib import Path

import numpy as np
from scipy.interpolate import PchipInterpolator
from scipy.spatial.transform import Rotation as R

app = Path(__file__).resolve().parents[2]
target = app / 'src/renderer/actor/clips/stretch.json'
bones = ['root', 'hips', 'chest', 'head', 'armL', 'foreL', 'armR', 'foreR',
         'thighL', 'shinL', 'thighR', 'shinR']

# Frame, rise, toe roll (fraction), pelvis/chest/head pitch, head tilt,
# shoulder up/forward, upper pitch/yaw, forearm pitch/yaw, fist closure.
# The two arm directions are independent in chest space. The rapid turn
# at 26..32 brings the fists around the side locks before they rise.
keys = np.array([
    [0, 0, 0, 0, 0, 0, 0, 0, 0, -63, 0, -70, 0, 0],
    [3, 0, 0, 0, 0, 0, 0, 0, 0, -63, 0, -70, 0, 0],
    [6, -0.6, 0, 0.5, -0.3, 0, 0, 0.2, 0.7, -55, 15, -36, 38, 0.63],
    [9, -2.45, 0, 1, -0.7, -0.7, 0, 0.85, 3.5, -35, 39, 16, 94, 1],
    [12, -4.37, 0, 2, -1, -1.6, -0.5, 1.6, 5.7, -22, 52, 46, 115, 1],
    [15, -4.92, 0, 2.7, -1.2, -2, 0, 1.8, 6, -19, 54, 53, 114, 1],
    [20, -5.5, 0, 3, -1, -2, 0, 2, 6, -19, 54, 54, 114, 1],
    [24, -5.56, 0, 3, -1.2, -2, 0.5, 2, 6, -19, 54, 54, 114, 1],
    [26, -4.85, 0, 2.4, -1.9, -3, 0.6, 2.1, 6, -16, 52, 52, 100, 1],
    [29, -1.69, 0.04, 0.4, -3.4, -4, 0.8, 2.45, 6, -6, 37, 45, 57, 1],
    [32, 1.22, 0.48, -0.8, -4.3, -5.9, 0.9, 2.93, 5.6, 14, 21, 34, 18, 1],
    [36, 2.88, 0.95, -1.8, -4.9, -6.9, 1, 3.13, 5, 33, 7, 30, 5, 1],
    [40, 3.04, 1, -2, -5, -7, 1, 3.2, 5, 36, 6, 30, 4, 1],
    [44, 2.98, 0.985, -2, -5, -7, 1.4, 3.16, 5, 35.2, 6, 29.6, 4, 1],
    [48, 3, 0.99, -2, -5, -7, 1.3, 3.2, 5, 35.7, 6, 30, 4, 1],
    [52, 2.94, 0.97, -1.9, -4.9, -6.9, 1, 3.14, 5, 35, 7, 29.7, 5, 1],
    [55, 2.87, 0.95, -1.8, -4.8, -6.8, 0.9, 3.12, 5, 35, 8, 29.8, 6, 1],
    [57, 2.04, 0.73, -1.4, -4, -6, 0.7, 2.68, 4.7, 29, 12, 27, 10, 1],
    [59, -0.39, 0.19, 0, -3, -4, 0.6, 1.52, 4, 12, 19, 17, 19, 1],
    [61, -2.96, 0, 2, -1.8, -2.1, 0.35, 0.55, 3, -5, 24, 4, 23, 1],
    [64, -4.17, 0, 3, -0.5, -1, 0, -0.25, 1.7, -17, 22, -10, 22, 1],
    [66, -3.83, 0, 2.9, -0.6, -0.7, -0.3, -0.42, 1.5, -23, 20, -17, 20, 1],
    [70, -1.52, 0, 1.9, -0.7, -0.6, -0.45, -0.31, 1, -37, 14, -29, 16, 0.8],
    [74, -0.32, 0, 0.4, -0.39, -0.4, -0.3, 0, 0.45, -51, 7, -47, 8, 0.28],
    [79, 0, 0, 0, -0.18, -0.2, 0, 0.07, 0.07, -64, 1, -70, 1, 0],
    [85, 0, 0, 0, 0, 0, 0, 0, 0, -63, 0, -70, 0, 0],
    [89, 0, 0, 0, 0, 0, 0, 0, 0, -63, 0, -70, 0, 0],
])
count = int(keys[-1, 0]) + 1
sample = PchipInterpolator(keys[:, 0], keys[:, 1:])(np.arange(count))
z, toe, hips, chest, head, tilt, up, forward, arm, yaw, fore, turn, grip = sample.T


def rotate(axis, angles):
    return R.from_euler(axis, angles, degrees=True)


# live.js applies stand() first. Remove that bind rotation when exporting
# the shoulder and compute the elbow relative to its moving parent.
rest = rotate('y', -7) * rotate('x', -63)
bend = rotate('x', -7)
base = rotate('y', -7 * (1 - grip))
upper = base * rotate('z', -yaw) * rotate('x', arm)
lower = base * rotate('z', -turn) * rotate('x', fore)
rot = np.zeros((count, len(bones), 3))
rot[:, 1, 1] = hips
rot[:, 2, 1] = chest - hips
rot[:, 3, 1] = head - chest
rot[:, 3, 0] = tilt
rot[:, 4] = (upper * rest.inv()).as_euler('xyz', degrees=True)
rot[:, 5] = (upper.inv() * lower * bend.inv()).as_euler('xyz', degrees=True)
rot[:, 6:8] = rot[:, 4:6] * [-1, 1, -1]

zero = np.zeros(count)
clip = dict(version=1, name='stretch', fps=24, start='stand', end='stand', bones=bones,
            frames=np.c_[zero, z, rot.reshape(count, -1)], secondary=[],
            offsets=[['arm' + side, np.c_[up, forward]] for side in 'LR'],
            tracks=dict(side=zero, prone=zero, seated=zero, breath=zero,
                        gripL=grip, gripR=grip, step=toe),
            moods=[[0, 'open'], [16, 'shut'], [68, 'open']],
            events=[[0, 'enter'], [12, 'cheeks'], [24, 'dip'], [36, 'hold'],
                    [40, 'peak'], [55, 'release'], [64, 'settle'], [85, 'rest']])


def pack(values):
    return np.where(abs(values) < .00005, 0, values.round(4)).tolist()


target.write_text(json.dumps(clip, default=pack, separators=(',', ':'), allow_nan=False) + '\n')
