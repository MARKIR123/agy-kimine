"""Fit one 32-frame cycle from the two clean strides of the side-view clip.
Run in X:/agy-mocap with scripts/motion-trial on PYTHONPATH.
"""
import json
import cv2
import numpy as np
from scipy.interpolate import PchipInterpolator
from scipy.ndimage import gaussian_filter1d
from vision import app, out

video = cv2.VideoCapture(str(out.parent / 'walk-ref/walk-b.mp4'))
assert video.get(cv2.CAP_PROP_FPS) == 24
images = [video.read()[1] for _ in range(73)]
video.release()


def sole(frame, front):
    # The dark violet shoe and its lavender sole form one component until
    # the legs cross. Reject silhouettes joined to the tail or the other foot.
    b,g,r = frame[275:335,240:430].astype(int).transpose(2,0,1)
    mask = ((b-g > 26) & (b > 52) & (g < 192)).astype(np.uint8)
    _,cc,stats,_ = cv2.connectedComponentsWithStats(mask)
    shoes = []
    for j,(x,y,w,h,size) in enumerate(stats[1:],1):
        if not 270 < size < 580 or y+h < 28:
            continue
        v,u = np.where(cc == j)
        axis = np.linalg.eigh(np.cov([u,v]))[1][:,-1]
        angle = (np.degrees(np.arctan2(axis[1],axis[0]))+90)%180-90
        shoes.append([u.mean()+240,v.mean()+275,angle])
    return sorted(shoes)[-1 if front else 0] if len(shoes)==2 else [np.nan]*3


# Heel strikes in the two filmed cycles. Average both sides before mirroring.
strikes = [8,24,40,56]
stance = np.array([[sole(images[i+j],j<9) for j in range(17)] for i in strikes])
# The top of the shoe tilts the principal axis relative to the tread.
bias = np.nanmedian(stance[:,4:9,2])
pitch = np.nanmedian(stance[:,[0,1,2,13,14,15,16],2],axis=0)-bias
pitch[:3] = np.maximum(pitch[:3],[-25,-20,-12])
rear = np.array([[sole(images[i+j],False) for j in range(9)] for i in strikes])
push = np.nanmedian(rear[:,1:,2],axis=0)-bias
# At the crossing the feet merge for three frames. Interpolate until the
# marked shoe is visible ahead of the support leg again.
forward = np.array([sole(images[8+j],True)[2] for j in [13,14,15]])-bias
keys = np.array([0,1,2,4,11,13,14,15,16,*range(17,25),29,30,31,32])
angles = np.r_[pitch[:3],0,0,pitch[3:],push,forward,pitch[0]]
valid = np.isfinite(angles)
angles = PchipInterpolator(keys[valid],angles[valid])(np.arange(32))
# Side-view ankle centres in native dots, relative to the hip. The first
# and last sample join the planted heel/toe arcs at their actual radii.
stride = 78
def planted(i):
    a = np.radians(angles[i%32])
    q = -8.4 if a < 0 else 10.2
    return [stride*(.25-i/32)+q*(1-np.cos(a))+8.83*np.sin(a),
            q*np.sin(a)+8.83*(np.cos(a)-1)]

# Track the ankle/boot seam through occlusions with sparse manual keys.
# Horizontal points are measured relative to the skirt centre at 2:1.
keys = [18,19,20,22,24,26,28,29,30,31,32]
anchors = [planted(18),[-18,6],[-18,7],[-14,9],[-7,11],[1,11],
           [8,7],[11,5],[14,4],[15.7,3.3],planted(0)]
ankle = PchipInterpolator(keys,anchors)(range(18,33))
# Wrist sweep at 2-frame intervals. Remove the small camera translation
# using the matching shoulder, then enforce opposite arms half a cycle apart.
wrist = np.array([178,178,174,165,153,140,129,119,107,106,108,114,123,139,157,171])
arm = np.degrees(np.arcsin((wrist-142)/70))
arm = gaussian_filter1d((arm-np.roll(arm,8))/2,.65,mode='wrap')
profile = dict(pitch=angles.round(3).tolist(),swing=ankle.round(3).tolist(),
               arm=arm.round(3).tolist())
print(profile)
target = app/'src/renderer/actor/walk-profile.json'
target.write_text(json.dumps(profile,separators=(',',':'),allow_nan=False)+'\n')
