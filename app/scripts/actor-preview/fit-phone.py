"""Run with X:/agy-mocap as cwd, app/scripts/motion-trial on PYTHONPATH.
Pass the phone-ref directory. Reuses the rig calibration and LK from fit-think.
All reconstruction is CPU only. Only the fitted clip is shipped.
"""
import sys, json
from pathlib import Path
import numpy as np
import cv2
from scipy.ndimage import gaussian_filter1d
from scipy.spatial.transform import Rotation as R
from scipy.interpolate import PchipInterpolator as Curve
from vision import app, out, names, heads, bind, track

ref=Path(sys.argv[1])
# Screen-left palm, screen-right palm, eye corners. Seed both sides of each
# pocket occlusion; generated fingers switch identity in the dirty intervals.
seeds=[
 {11:[272,259,371,261,290,160,340,160],16:[277,250,370,261,288,169,338,167],
  21:[283,249,370,260,288,170,337,166],24:[275,244,369,261,288,170,337,166],
  27:[261,223,370,261,288,170,337,166],30:[261,223,363,252,289,170,338,166],
  33:[280,222,342,237,292,167,342,165],36:[306,219,333,220,295,154,346,154],
  39:[307,219,334,219,295,154,346,154],51:[307,219,334,219,295,154,346,154],
  54:[298,211,334,219,296,156,345,156],57:[295,207,334,219,295,159,346,159],
  60:[301,210,333,219,295,156,346,156],86:[293,214,333,219,295,156,346,156],
  90:[298,211,333,219,295,156,346,156],108:[303,220,334,220,295,156,346,156],
  117:[305,218,334,219,295,156,346,156]},
 {42:[304,219,334,220,295,160,346,160],46:[293,225,325,233,291,166,340,165],
  49:[274,226,328,241,287,168,336,165],52:[268,225,333,244,284,168,334,165],
  56:[278,233,340,249,284,169,335,166],59:[282,240,342,249,285,169,335,166],
  64:[282,245,343,248,285,168,335,164],67:[275,252,359,253,290,165,341,164],
  70:[254,257,384,258,295,151,345,151],75:[261,261,379,261,295,152,345,152],
  81:[264,260,376,260,295,154,345,154]}]
paths=[]
for a,marks in zip('ab',seeds):
    cap=cv2.VideoCapture(str(ref/f'phone-{a}.mp4'))
    assert cap.get(5)==24 and cap.get(7)==120
    images=[cap.read()[1] for _ in range(120)]
    cap.release()
    gray=[cv2.cvtColor(i,cv2.COLOR_BGR2GRAY) for i in images]
    p=np.zeros((120,4,2))
    for j,k in zip(marks,list(marks)[1:]):
        first,last=[np.reshape(marks[t],(4,2)) for t in (j,k)]
        f,ok=track(gray,j,k,first)
        b,valid=track(gray,k,j,last)
        t=np.linspace(0,1,k-j+1)[:,None,None]
        linear=first*(1-t)+last*t
        p[j:k+1]=np.where(ok[...,None],f,linear)*(1-t)+np.where(valid[::-1,...,None],b[::-1],linear)*t
    p[:min(marks)]=p[min(marks)]
    p[max(marks):]=p[max(marks)]
    paths.append(gaussian_filter1d(p,.72,axis=0))

# Transfer the side of the device between the hands at chest level. Keep
# the leading wrist outside the case, with the index reaching behind it.
N=181
i=np.arange(N)
def ease(a,b):
    t=np.clip((i-a)/(b-a),0,1)
    return t*t*(3-2*t)
def keys(*rows):
    x,*y=np.array(rows).T
    return Curve(x,np.array(y).T,axis=0)(i).squeeze()
def sample(src,pts):
    return np.array([np.interp(pts,np.arange(120),a) for a in src.reshape(120,-1).T]).T.reshape(N,4,2)
a=sample(paths[0],np.interp(i,[0,26,32,51,60,71,84,102,118,129,144],
    [11,37,39,51,60,86,90,108,117,51,60]))
b=sample(paths[1],np.interp(i,[144,148,164,180],[42,44,60,79]))
obs=np.where((i>=145)[:,None,None],b,a)
reach=ease(0,9)*(1-ease(162,180))
# Real motion relative to the local group, bounded against tracking drift.
flutter=np.clip(obs-gaussian_filter1d(obs,3.5,axis=0),-3,3)*.17
flutter*= (ease(1,10)*(1-ease(170,179)))[:,None,None]
flutter[24:30]=flutter[141:147]=0
# Each stroke has an approach, dwell and a retreat. Long strokes use the
# measured 54..60 and 86..90 paths, retimed and clamped below the chin.
tap=np.zeros(N); slide=np.full(N,.5); point=np.zeros(N)
events=[[0,'enter'],[26,'hold']]
for j,k,sign in [(33,35,0),(40,42,0),(51,60,1),(74,76,0),(81,83,0),(94,105,-1),(121,124,0),(137,139,0)]:
    tap=np.maximum(tap,ease(j-3,j)*(1-ease(k,k+3)))
    point=np.maximum(point,ease(j-6,j-2)*(1-ease(k+2,k+7)))
    slide+=sign*(ease(j,k)-.5)*(ease(j-5,j)*(1-ease(k,k+5)))
    events.append([j,'swipe' if sign else 'tap'])
events+=[[146,'release'],[180,'rest']]
reveal=ease(10,17)*(1-ease(155,163))
transfer=ease(23,26)*(1-ease(146,149))
gaze=ease(1,6)*(1-ease(165,171))
pitch=keys((0,0),(8,9),(19,9),(26,4.5),(146,4.5),(159,9),(164,10),(172,-4),(180,0))
side=keys((0,0),(9,-10),(18,-11),(26,0),(146,0),(156,-12),(164,-12),(172,1),(180,0))
frames=np.zeros((N,len(names),3))
frames[:,3,1]=pitch+flutter[:,2,1]*.5+tap*.9
frames[:,3,0]=-side*.23+(flutter[:,2,1]-flutter[:,3,1])*.42
frames[:,3,2]=side+flutter[:,2,0]*.48
frames[:,2,0]=-side*.13
frames[:,2,1]=1.4*reach
frames[:,2,2]=side*.28
offsets=[];sizes=[];grips=[]
def align(u,v):
    u=u/np.linalg.norm(u);v=v/np.linalg.norm(v)
    q=np.r_[np.cross(u,v),1+u@v]
    return R.from_quat(q)
def rot(x):
    return R.from_euler('xyz',x,degrees=True)
# X is forward, Y is horizontal, Z up. Pin each wrist to the tracked palm
# while preserving upper arm length. Foreshortening is assigned to the sleeve.
meet=ease(19,26)*(1-ease(146,154))
for s,j,sign,h in [('L',4,1,1),('R',6,-1,0)]:
    right=s=='R'
    u0=R.from_matrix(bind[j]); lo0=u0*R.from_matrix(bind[j+1])
    axis=np.array([0,sign,0])
    base=heads[j]+u0.apply(heads[j+1]-heads[j])
    cuff=np.array([7.45,sign*40.6,31])-heads[j+1]
    rest=base+lo0.apply(cuff+axis*3.4)
    if right:
        palm=keys((0,*rest),(6,17,-17,7),(10,20,-15.8,7.4),(16,24,-23,18),
          (19,25,-23,18.8),(22,25,-14,20),(26,25,-7.4,22),(146,25,-7.4,22),
          (154,25,-22,18.5),(157,24,-19,16),(164,19,-15.5,8),
          (168,18,-15.5,8),(173,14,-24,2),(180,*rest))
        palm[:,1]-=point*4.45-tap*1.85
        palm[:,2]+=point*(.4+(slide-.5)*4.8)
        palm[:,0]-=point*2.8+tap*1.25
        grip=ease(1,9)*(1-ease(165,174))
        active=ease(0,8)*(1-ease(168,180))
    else:
        palm=keys((0,*rest),(17,*rest),(20,18,18,8),(23,22,11,16),
          (26,25,7.4,22),(146,25,7.4,22),(154,23,11,11),(164,22,11,10),
          (168,20,13,9),(173,14,24,2),(180,*rest))
        grip=ease(17,24)*(1-ease(165,174))
        active=ease(17,25)*(1-ease(168,180))
    # Correct controls with two-way LK displacement and the measured head bob.
    palm[:,1]+=flutter[:,h,0]*active*.72
    palm[:,2]-=flutter[:,h,1]*active*.8
    # The brooch extends past the chest. Bring the wrist and screen out
    # together so the hidden fingertip clears the bow.
    palm[:,0]+=active*5.4
    if right:
        # Keep the outside of the fist in front of the raised skirt trim.
        palm[:,0]+=active*4*(1-ease(9,16)+ease(157,164))
    palm[:,2]+=2.65*meet-.45*tap
    # Keep the hand path smooth through the fast release at the hem.
    palm[:]=gaussian_filter1d(palm,.75,axis=0)
    palm[0]=palm[-1]=rest
    grips.append(grip)
    offsets.append(['arm'+s,np.zeros((N,2))])
    sizes.append(['fore'+s,np.ones((N,3))])
    for t in i:
        w=active[t]
        if not w and np.allclose(rest,palm[t]):continue
        chest=rot(frames[t,2])
        p=heads[2]+chest.inv().apply(palm[t]-heads[2])
        y=sign*min(26.,max(19.,abs(p[1])+10.75))
        # Raise the elbows as the hands meet. The rim faces the case
        # and remains just below the wrist along the full swipe.
        elbow_z=max(15.,p[2]-2.4-.65*meet[t])
        e=np.array([p[0]-5.,y,elbow_z])
        e=e*w+base*(1-w)
        d=e-heads[j]
        unit=d/np.linalg.norm(d)
        length=np.linalg.norm(heads[j+1]-heads[j])
        # Y must stay at the shoulder pivot, only X/Z have translation tracks.
        yz=np.clip(d[1]/length,-.92,.92)
        unit[[0,2]]*=np.sqrt((1-yz**2)/(1-unit[1]**2))
        unit[1]=yz
        delta=d-unit*length
        offsets[-1][1][t]=delta[[2,0]]
        upper=align(base-heads[j],unit)*u0
        v=p-e
        scale=np.clip((np.linalg.norm(v)-3.4)/14.41,.59,1.16)
        sizes[-1][1][t]=[1-.18*grip[t],scale,1-.24*grip[t]]
        target=cuff*sizes[-1][1][t]+axis*3.4
        lower=align(lo0.apply(target),v)*lo0
        frames[t,j]=(upper*u0.inv()).as_euler('xyz',degrees=True)
        frames[t,j+1]=(upper.inv()*lower*R.from_matrix(bind[j+1]).inv()).as_euler('xyz',degrees=True)
    for k in [j,j+1]:
        quats=rot(frames[:,k]).as_quat()
        for t in i[1:]:
            if quats[t-1]@quats[t]<0:quats[t]*=-1
        smooth=gaussian_filter1d(quats,1.03,axis=0)
        frames[1:-1,k]=R.from_quat(smooth[1:-1]).as_euler('xyz',degrees=True)
        diff=(rot(frames[1:,k])*rot(frames[:-1,k]).inv()).magnitude()
        print(s,k,'max step',round(np.rad2deg(max(diff)),2),np.argmax(diff))
# Match both the value and the tangent at the hold/release seam. Smooth
# each shoulder into this common two-handed rest over the adjacent frames.
for values in [frames]+[v for _,v in sizes+offsets]:
    rest=(values[26]+values[146])*.5
    for boundary in [26,146]:
        for j in range(-2,3):
            w=1 if abs(j)<=1 else .42
            values[boundary+j]+=w*(rest-values[boundary+j])
zero=np.zeros(N)
secondary=[['lockL',0,10*reach],['lockR',0,-10*reach],['earL',1,-3*tap],['earR',1,3*tap]]
clip=dict(version=1,name='phone',fps=24,start='stand',end='stand',bones=names,
    frames=np.c_[zero,zero,frames.reshape(N,-1)],secondary=secondary,scales=sizes,offsets=offsets,
    tracks=dict(side=zero,prone=zero,seated=zero,breath=zero,gripL=grips[0],gripR=grips[1],
        gaze=gaze,tap=tap,reveal=reveal,transfer=transfer,point=point,slide=slide),
    moods=[[0,'open'],[171,'smile'],[179,'open']],events=events)
target=app/'src/renderer/actor/clips/phone.json'
target.write_text(json.dumps(clip,default=lambda a:np.round(a,3).tolist(),separators=(',',':'),allow_nan=False)+'\n')
