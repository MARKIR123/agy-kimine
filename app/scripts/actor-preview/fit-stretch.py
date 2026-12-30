"""CPU fit. Run in X:/agy-mocap with app/scripts/motion-trial on PYTHONPATH."""
import json
import cv2
import numpy as np
from scipy.interpolate import PchipInterpolator
from scipy.ndimage import gaussian_filter1d
from scipy.spatial.transform import Rotation as R
from vision import app, out, names, heads, bind, track

cap = cv2.VideoCapture(str(out.parent / 'stretch-ref/stretch-a.mp4'))
assert cap.get(5) == 24 and cap.get(7) == 120
N = 109
i = np.arange(N)
gray = [cv2.cvtColor(cap.read()[1], cv2.COLOR_BGR2GRAY) for _ in i]
cap.release()

# Re-seed palms and eye corners on each side of the overlap. Blend both
# directions of LK, falling back to the line only for rejected points.
marks = {
    0: (271,252,369,252,290,166,350,166),
    6: (271,252,369,252,290,166,350,166),
    9: (280,265,360,265,290,167,350,167),
    12: (306,257,334,257,290,168,350,168),
    15: (313,250,327,250,290,169,350,169),
    21: (312,223,328,223,290,167,350,167),
    24: (312,209,328,209,290,166,350,166),
    27: (307,186,333,186,290,166,350,166),
    30: (296,155,344,155,290,161,350,161),
    33: (278,132,362,132,290,159,350,159),
    36: (256,118,384,118,290,157,350,157),
    42: (247,114,393,114,290,153,350,153),
    45: (247,107,393,107,290,150,350,150),
    48: (270,94,370,94,290,148,350,148),
    51: (286,77,354,77,290,145,350,145),
    54: (299,72,341,72,290,144,350,144),
    66: (299,72,341,72,290,144,350,144),
    74: (299,72,341,72,290,144,350,144),
    78: (270,90,370,90,290,151,350,151),
    81: (231,139,409,139,290,160,350,160),
    84: (218,202,422,202,290,166,350,166),
    87: (236,238,404,238,290,168,350,168),
    93: (267,258,373,258,290,166,350,166),
    102: (271,252,369,252,290,166,350,166),
    108: (271,252,369,252,290,166,350,166),
}
obs = np.zeros((N,4,2))
for a,b in zip(marks,list(marks)[1:]):
    x,y = [np.reshape(marks[f],(4,2)) for f in (a,b)]
    f,ok = track(gray,a,b,x)
    r,valid = track(gray,b,a,y)
    u = np.linspace(0,1,b-a+1)[:,None,None]
    line = x*(1-u)+y*u
    obs[a:b+1] = np.where(ok[...,None],f,line)*(1-u) + np.where(valid[::-1,...,None],r[::-1],line)*u
obs = gaussian_filter1d(obs,.85,axis=0)

def ease(a,b):
    t = np.clip((i-a)/(b-a),0,1)
    return t*t*(3-2*t)

def keys(*rows):
    a = np.array(rows)
    return PchipInterpolator(a[:,0],a[:,1:])(i).squeeze()

def rot(v):
    return R.from_euler('xyz',v,degrees=True)

def align(u,v):
    u,v = u/np.linalg.norm(u),v/np.linalg.norm(v)
    return R.from_quat(np.r_[np.cross(u,v),1+u@v])

# Map vertical displacement from video dots to the rig. Use both wrists
# for the push and release. The clasp on the crown is replaced by a wide Y.
active = ease(5,12)*(1-ease(93,102))
hold = ease(48,54)*(1-ease(74,83))
grip = ease(6,12)*(1-ease(87,98))
dip = keys((0,0),(6,0),(15,1),(25,0),(83,0),(87,.98),(96,0),(108,0))
lift = (166-obs[:,2:,1].mean(axis=1))/22
reach = np.clip(lift,0,1)*ease(25,37)*(1-ease(76,85))
tremble = np.sin((i-54)*1.7)*hold
frames = np.zeros((N,len(names),3))
frames[:,2,1] = 1.8*dip-3.6*reach-.22*tremble
frames[:,3,1] = 3*dip-5.8*reach
frames[:,3,0] = np.clip(np.diff(obs[:,2:,1],axis=1).ravel(),-2,2)*.26*active
offsets,sizes = [],[]
for side,j,sign,h in [('L',4,1,1),('R',6,-1,0)]:
    arm,fore = R.from_matrix(bind[j:j+2])
    axis = np.array([0,sign,0])
    link = heads[j+1]-heads[j]
    cuff = np.array([7.45,sign*40.6,31])-heads[j+1]
    base = heads[j]+arm.apply(link)
    rest = base+(arm*fore).apply(cuff+axis*4.05)
    mirror = [1,sign,1]
    hand = keys((0,*rest),(5,*rest),(10,22,15*sign,6),(15,30,4*sign,12),
        (21,31,2.9*sign,26),(24,31,4.1*sign,29),(27,31,19*sign,34),
        (30,30,31*sign,45),(36,28,41*sign,58),(44,24,43*sign,65),
        (54,29,38*sign,84),(74,29,38*sign,84),(78,25,44*sign,68),
        (81,20,48*sign,48),(84,19,47*sign,31),(87,17,39*sign,15),
        (94,13,24*sign,2),(102,*rest),(108,*rest))
    elbow = keys((0,*(base*mirror)),(5,*(base*mirror)),(10,19,23,17),
        (15,26,20,18),(21,29,20,26),(24,30,22,26),(27,30,28,22),
        (30,29,29,29),(36,27,30,41),(44,24,31,47),
        (54,28,32,52),(74,28,32,52),(78,24,32,47),
        (81,19,31,39),(84,17,29,31),(87,15,26,24),
        (94,12,19,19),(102,*(base*mirror)),(108,*(base*mirror)))*mirror
    # Calibrated palm height outside occlusion; preserve small asymmetries
    # but keep the fists together at the brooch and away from the cheeks.
    pixel = (heads[3,2]-rest[2])/(252-192)
    measured = rest[2]+(252-obs[:,h,1])*pixel
    hand[:,2] += np.clip(measured-hand[:,2],-3,3)*.48*active*(1-hold)*(1-ease(20,25)+ease(30,36))
    hand[:,1] += np.clip(obs[:,h,0]-320-hand[:,1]/pixel,-3,3)*.24*active*(1-ease(9,13)+ease(28,33))
    hand[:,2] += .34*tremble
    shift = np.zeros((N,2))
    upper_size,lower_size = np.ones((2,N,3))
    offsets.append(['arm'+side,shift])
    sizes.extend([['arm'+side,upper_size],['fore'+side,lower_size]])
    for t in range(6,102):
        chest = rot(frames[t,2])
        e,p = heads[2]+chest.inv().apply([elbow[t]-heads[2],hand[t]-heads[2]])
        # Solve the shoulder translation in the chest plane. Arm scaling
        # also affects the elbow frame, so undo it before solving the cuff.
        d = e-heads[j]
        sy = 1+active[t]*np.clip((np.linalg.norm(d)-16)/17,0,.65)+.53*hold[t]
        upper_size[t,1] = sy
        length = np.linalg.norm(link*upper_size[t])
        unit = d/np.linalg.norm(d)
        y = np.clip(d[1]/length,-.94,.94)
        unit[[0,2]] *= np.sqrt((1-y*y)/(1-unit[1]**2))
        unit[1] = y
        shift[t] = (d-length*unit)[[2,0]]
        upper = align(arm.apply(link*upper_size[t]),unit)*arm
        local = upper.inv().apply(p-e)/upper_size[t]
        scale = (np.linalg.norm(local)-4.05)/abs(cuff[1])
        lower_size[t] = [1-.18*grip[t]-.12*hold[t],np.clip(scale,.65,1.92),1-.26*grip[t]-.14*hold[t]]
        target = cuff*lower_size[t]+axis*4.05
        lower = align(fore.apply(target),local)*fore
        frames[t,j] = (upper*arm.inv()).as_euler('xyz',degrees=True)
        frames[t,j+1] = (lower*fore.inv()).as_euler('xyz',degrees=True)
    for k in [j,j+1]:
        q = rot(frames[:,k]).as_quat()
        for t in i[1:]:
            if q[t-1]@q[t]<0: q[t]*=-1
        frames[6:102,k] = R.from_quat(gaussian_filter1d(q,.88,axis=0)[6:102]).as_euler('xyz',degrees=True)
        diff = (rot(frames[1:,k])*rot(frames[:-1,k]).inv()).magnitude()
        print(side,k,'max step',round(np.rad2deg(max(diff)),2),np.argmax(diff))
    for a in [shift,upper_size,lower_size]:
        a[6:102] = gaussian_filter1d(a,.88,axis=0)[6:102]

zero = np.zeros(N)
clip = dict(version=1,name='stretch',fps=24,start='stand',end='stand',bones=names,
    frames=np.c_[zero,1.58*hold-dip,frames.reshape(N,-1)],secondary=[],scales=sizes,offsets=offsets,
    tracks=dict(side=zero,prone=zero,seated=zero,breath=zero,gripL=grip,gripR=grip,step=hold),
    moods=[[0,'open'],[32,'shut'],[93,'open']],
    events=[[0,'enter'],[15,'dip'],[21,'meet'],[54,'hold'],[75,'release'],[87,'settle'],[102,'rest']])
target = app/'src/renderer/actor/clips/stretch.json'
def pack(values):
    rounded = np.round(values,4)
    rounded[rounded == 0] = 0  # Canonicalize negative zero at the standing seams.
    return rounded.tolist()

target.write_text(json.dumps(clip,default=pack,separators=(',',':'),allow_nan=False)+'\n')
