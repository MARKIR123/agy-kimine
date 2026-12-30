"""Run in X:/agy-mocap with scripts/motion-trial on PYTHONPATH.
CPU-only. Reuses the sleep clip calibration and the two-way LK tracker.
"""
import json
import cv2
import numpy as np
from scipy.ndimage import gaussian_filter1d
from scipy.optimize import least_squares
from scipy.spatial.transform import Rotation as R, Slerp
from vision import app, bind, heads, names, out, track

cap = cv2.VideoCapture(str(out.parent / 'think-ref/think-a.mp4'))
assert cap.get(5) == 24 and cap.get(7) == 120
images = [cap.read()[1] for _ in range(120)]
cap.release()
gray = [cv2.cvtColor(i, cv2.COLOR_BGR2GRAY) for i in images]
# Wrist, elbow, opposite palm and elbow, eye corners, hem and shoe.
# Re-seed at the crossing where one cuff occludes the other.
landmarks = {
    11: [[257,249],[293,219],[383,249],[355,219],[296,165],[331,165],[321,275],[285,323]],
    15: [[276,254],[285,222],[376,258],[360,222],[295,163],[330,163],[322,274],[285,322]],
    18: [[314,239],[285,221],[349,261],[355,224],[296,163],[331,163],[324,276],[269,316]],
    20: [[325,213],[286,223],[331,251],[353,225],[296,163],[331,163],[325,276],[266,312]],
    22: [[317,193],[294,225],[312,246],[352,225],[296,163],[331,163],[326,276],[264,309]],
    24: [[303,187],[296,225],[301,239],[349,225],[296,163],[331,163],[326,276],[260,308]],
    27: [[298,188],[298,227],[298,236],[350,226],[296,163],[331,163],[326,276],[259,312]],
}
paths = np.zeros((120,8,2))
keys = list(landmarks)
for a,b in zip(keys,keys[1:]+[119]):
    p,ok = track(gray,a,b,landmarks[a])
    if b in landmarks:
        back,valid = track(gray,b,a,landmarks[b])
        back,valid = back[::-1],valid[::-1]
        t = np.linspace(0,1,len(p))[:,None,None]
        ref = (1-t)*landmarks[a]+t*landmarks[b]
        p = (1-t)*np.where(ok[...,None],p,ref)+t*np.where(valid[...,None],back,ref)
    else:
        for j in range(1,len(p)):
            p[j,~ok[j]]=p[j-1,~ok[j]]
    paths[a:b+1]=p
paths[:11]=paths[11]
paths=gaussian_filter1d(paths,1,axis=0)
np.save('think-tracks.npy',paths)
# Find the raised toe from the dark shoe silhouette, normalizing its
# minima to a flat sole even though the video never plants it completely.
shoe = np.array([np.quantile(np.where(im[294:337,245:320].max(axis=2)<110)[0],.5)
                 for im in images])
tap = np.clip((20-gaussian_filter1d(shoe,.75))/3.5,0,1)
def ease(t):
    t=np.clip(t,0,1)
    return t*t*(3-2*t)

# 21 samples of entry, 96 samples of seamless hold, 12 of recovery.
# The film has no recovery. Unwind the fitted entry in reverse.
n=130
i=np.arange(n)
source=np.interp(i,[0,21,117,129],[11,25,119,11])
source[118:]=np.linspace(25,11,13)[1:]
def sample(a):
    return np.interp(source,np.arange(len(a)),a)

def stage(a,b):
    return ease((np.minimum(i,(129-i)*21/12)-a)/(b-a))
hold = ease((i-21)/5)*ease((117-i)/6)
tracks=paths.transpose(1,2,0)
def measured(p,k):
    v=sample(tracks[p,k])
    return (v-np.median(v[25:115]))*.48*hold
shift=stage(0,15)
weight=stage(12.6,21)
eyes=stage(8,12)
foot=stage(4,18)
roll=2.7*weight+np.clip((measured(4,1)-measured(5,1))*.65,-.6,.6)
dx=np.clip(measured(6,0),-.6,.6)
lean=3.8*shift+dx
frames=np.zeros((n,len(names),3))
frames[:,0,0]=-lean
frames[:,1,0]=lean
frames[:,2,0]=1.6*shift
frames[:,3,0]=roll
frames[:,3,1]=5*weight
frames[:,3,2]=-11*weight+np.clip(measured(4,0),-.5,.5)
frames[:,8,0]=-4.8*shift
# A small step, with the pelvis settling over the planted left shoe.
frames[:,10,2]=-39*foot
hands=[]
offsets=[]
scales=[]
def rot(v):
    return R.from_euler('xyz',v,degrees=True)

for side,sgn,j,h in [('L',1,4,2),('R',-1,6,0)]:
    left=side=='L'
    t=stage(2,18) if left else stage(5,20)
    grip=ease(2.5*t)
    hands.append(grip)
    sizes=np.array([.82,1.245,.62] if left else [.82,1.,.71])
    scales.append(['fore'+side,1+t[:,None]*(sizes-1)])
    offsets.append(['arm'+side,np.zeros((n,2))])
    reach=5.8 if left else 3.75
    # Retarget the camera coordinates to the model's shoulder/cheek line.
    # In depth keep the support palm directly below the loaded elbow.
    elbow=np.array([25.,11.,13.3] if left else [23.,-12.4,17.6])
    palm=np.array([24.55,-12.4,12.82] if left else [19.95,-13.,36.2])
    ref=np.median(paths[28:115,h:h+2],axis=0)
    armbind=R.from_matrix(bind[j])
    wristbind=armbind*R.from_matrix(bind[j+1])
    # Use the elbow and wrist observations to solve the two segment axes
    # and shoulder compensation. Penalize pointing a cuff at the viewer.
    def residual(x,p,e):
        a,b,c,d,up,fwd=x
        upper=rot([a,0,b])
        lower=rot([c,0,d])
        origin=heads[j]+[fwd,0,up]
        joint=origin+upper.apply(heads[j+1]-heads[j])
        tip=joint+lower.apply(([7.45,40.6*sgn,31]-heads[j+1])*sizes+[0,sgn*reach,0])
        return np.r_[joint-e,1.8*(tip-p),.06*up,.06*(fwd-10),.03*(d-(-180 if left else 100))]
    initial=[-55,-120,0,-180,-5,12] if left else [50,65,-79,95,-1,10]
    ans=initial
    for k in range(n):
        if k>=117:
            continue
        # Unproject through the translated pelvis and leaning chest.
        chest=rot(frames[k,2])
        pelvis=rot(frames[k,0]).apply(heads[1]-heads[0])+heads[0]-heads[1]
        centre=heads[2]+pelvis+[0,0,-.45*shift[k]]
        def goal(target,point):
            y,z=measured(point,0)[k],-measured(point,1)[k]
            return heads[2]+chest.inv().apply(target+[0,y*.46,z*.36]-centre)
        p,e=goal(palm,h),goal(elbow,h+1)
        ans=least_squares(residual,ans,args=(p,e),max_nfev=22).x
        a,b,c,d,up,fwd=ans
        offsets[-1][1][k]=[up*t[k],fwd*t[k]]
        upper=Slerp([0,1],R.concatenate([armbind,rot([a,0,b])]))(t[k])
        lower=Slerp([0,1],R.concatenate([wristbind,rot([c,0,d])]))(t[k])
        # Respect the outward sweep at entry without turning either sleeve
        # square to the camera as the hands cross.
        sweep=np.sin(np.pi*t[k])
        screen=np.array([sample(tracks[h,l])[k] for l in range(2)])
        delta=(screen-ref[0])*.48
        lower=rot([sgn*np.clip(delta[1]*.32,-12,12)*sweep,0,
                   (-29 if left else -19)*sweep+np.clip(delta[0]*.24,-7,7)*sweep])*lower
        frames[k,j]=(upper*armbind.inv()).as_euler('xyz',degrees=True)
        frames[k,j+1]=(upper.inv()*lower*R.from_matrix(bind[j+1]).inv()).as_euler('xyz',degrees=True)
    print(side,'fit',ans.round(3),'palm/elbow',residual(ans,p,e)[:6].round(3))
    for k in range(117,n):
        at=(129-k)*21/12
        offsets[-1][1][k]=[np.interp(at,i,c) for c in offsets[-1][1].T]
        for j0 in [j,j+1]:
            frames[k,j0]=Slerp(i[:22],rot(frames[:22,j0]))(at).as_euler('xyz',degrees=True)
    # Match the static contact frame on both sides of the seam.
    for k in [22,116,117]:
        frames[k,j:j+2]=frames[21,j:j+2]
        offsets[-1][1][k]=offsets[-1][1][21]
    for key,array in [('hand',h),('elbow',h+1)]:
        print(side,key,ref[array-h].round(2))
offsets.append(['hips',np.c_[-1.50*shift,0*shift]])
offsets.append(['chest',np.c_[1.05*shift,0*shift]])
# Reuse the measured grouped taps, ending each group on a flat sole.
lift=ease(sample(tap))*hold
beats=lift.copy()
lift[:]=0
for start,end,lo,hi in [(32,46,35,50),(46,60,50,65),(75,88,50,65),
                        (88,101,35,50),(101,115,50,65)]:
    lift[start:end]=np.interp(np.linspace(lo,hi,end-start),i,beats)
lift=gaussian_filter1d(lift,.6)
lift[lift<.045]=0
lift[lift>.98]=1
secondary=[['lockL',0,14*hands[0]],['lockR',0,-9*hands[1]],['earL',1,-4*weight],['earR',1,-7*weight]]
rows=np.c_[np.zeros((n,2)),frames.reshape(n,-1)]
zero=np.zeros(n)
clip=dict(version=1,name='think',fps=24,start='stand',end='stand',bones=names,
          frames=rows,secondary=secondary,scales=scales,offsets=offsets,
          tracks=dict(side=zero,prone=zero,seated=zero,breath=zero,gripL=hands[0],gripR=hands[1],
                      step=foot,tap=lift,gaze=eyes),
          moods=[[0,'open'],[9,'annoyed'],[125,'open']],
          events=[[0,'enter'],[21,'hold'],[117,'release'],[129,'rest']])
def convert(a):
    return np.round(a,3).tolist()
target=app/'src/renderer/actor/clips/think.json'
text=json.dumps(clip,default=convert,separators=(',',':'),allow_nan=False)
target.write_text(text+'\n')
print(target,len(text),'toe peaks',np.where(lift>.90)[0])
