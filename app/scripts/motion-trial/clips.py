"""Offline clip compiler. Run from the private trial directory (see README-clips)."""
import json
import sys
from pathlib import Path

import numpy as np
import cv2
from scipy.optimize import least_squares
from scipy.interpolate import PchipInterpolator, CubicSpline
from scipy.spatial.transform import Rotation, RotationSpline

from vision import actor, app, bind, names, heads, fk, out

folder = app/'src/renderer/actor/clips'
poses = json.loads(Path('clip-poses.json').read_text())
all_bones = actor['names']
secondary = [b for b in all_bones if b not in names]
scaled = ['skirtF','armL','foreL','armR','foreR']


def axis(k,deg):
    a = np.asarray(deg)
    return Rotation.from_euler('xyz'[k],a[...,None] if a.ndim else float(a),degrees=True).as_matrix()


def matrix(a):
    a = np.asarray(a)
    return Rotation.from_euler('xyz',a.reshape(-1,3),degrees=True).as_matrix().reshape(*a.shape[:-1],3,3)


def xyz(m):
    # Keep a continuous Euler branch across both gimbal boundaries. Runtime uses quaternions.
    a = Rotation.from_matrix(m.reshape(-1,3,3)).as_euler('xyz',degrees=True).reshape(*m.shape[:-2],3)
    alt = a*np.array([1,-1,1])+180
    last = np.zeros_like(a[0])
    for i in range(len(a)):
        p,q = [(r-last+180)%360-180 for r in (a[i],alt[i])]
        last = last+np.where((np.linalg.norm(p,axis=-1)<np.linalg.norm(q,axis=-1))[...,None],p,q)
        a[i] = last
    return a


def curve(f,*keys):
    return PchipInterpolator(*zip(*keys))(np.clip(f,keys[0][0],keys[-1][0]))


def step(f,a,b):
    t = np.clip((f-a)/(b-a),0,1)
    return t*t*(3-2*t)


def mix(a,b,u):
    return a+(b-a)*u


def spin(a,b,u):
    """Interpolate local orientations on the short arc."""
    delta = Rotation.from_matrix(np.swapaxes(a,-1,-2)@b).as_rotvec()
    return a@Rotation.from_rotvec(u[:,None]*delta).as_matrix()


def angles(d):
    rot = {n:np.eye(3) for n in all_bones}
    rot.update(zip(names,bind.copy()))
    for name,k,deg,*_ in d['pose']['turns']:
        rot[name] = axis(k,deg)@rot[name]
    return rot


def static(kind):
    if kind=='stand':
        return (np.zeros(2),dict(zip(names,bind)) | {n:np.eye(3) for n in secondary},
                {n:np.ones(3) for n in scaled})
    if kind=='curl':
        q = json.loads((folder/'nest.json').read_text())
        row = np.array(q['frames'][-1])
        rot = dict(zip(names,matrix(row[2:].reshape(-1,3))))
        rot.update({n:np.eye(3) for n in secondary})
        for n,k,values in q['secondary']:
            rot[n] = axis(k,values[-1])@rot[n]
        return row[:2],rot,{n:np.array(v[-1]) for n,v in q['scales']}
    d = poses[kind]
    return np.array([d['x'],-d['y']]),angles(d),{n:np.array(v,float) for n,v in d['pose']['scales']}


class Clip:
    def __init__(self,name,count,origin,end):
        self.name,self.start,self.end = name,origin,end
        self.f = np.arange(count)
        p,r,s = static(origin)
        self.p = np.tile(p.astype(float),(count,1))
        self.r = {n:np.tile(m,(count,1,1)) for n,m in r.items()}
        self.scale = {n:np.tile(m,(count,1)) for n,m in s.items()}
        self.track = {k:np.full(count,v,dtype=float) for k,v in dict(bedX=0,bedVisible=1,
            gripL=0,gripR=0,side=origin=='side',prone=origin=='prone',seated=origin=='sit',breath=1).items()}
        self.events = []
        self.moods = [(0,'shut')]

    def world(self,n):
        parent = actor['parents'][all_bones.index(n)]
        return self.r[n] if parent<0 else self.world(all_bones[parent])@self.r[n]

    def aim(self,n,goal):
        parent = actor['parents'][all_bones.index(n)]
        self.r[n] = self.world(all_bones[parent]).transpose(0,2,1)@goal

    def turn(self,n,k,d):
        self.r[n] = axis(k,d)@self.r[n]

    def save(self):
        def pack(a):
            return np.round(a,3).tolist()
        body = xyz(np.stack([self.r[b] for b in names],1))
        sec = xyz(np.stack([self.r[b] for b in secondary],1))
        data = dict(version=1,name=self.name,fps=24,start=self.start,end=self.end,bones=names,
            frames=pack(np.c_[self.p,body.reshape(len(self.f),-1)]),
            secondary=[[b,k,pack(sec[:,j,k])] for j,b in enumerate(secondary) for k in range(3)
                       if np.abs(sec[:,j,k]).max()>=.0005],
            scales=[[b,pack(self.scale[b])] for b in scaled],
            tracks={k:pack(x) for k,x in self.track.items()},moods=self.moods,events=self.events)
        check(data)
        folder.mkdir(exist_ok=True)
        (folder/(self.name+'.json')).write_text(json.dumps(data,separators=(',',':'),allow_nan=False)+'\n')
        sample(data)


def check(d):
    f = np.array(d['frames'])
    assert f.shape[1]==38 and d['bones']==names
    assert all(len(v)==len(f) for v in d['tracks'].values())
    assert all(0<=min(v)<=max(v)<=1 for k,v in d['tracks'].items() if k!='bedX')
    assert all(len(v)==len(f) for _,_,v in d['secondary'])
    assert all(np.shape(v)==(len(f),3) and np.min(v)>0 for _,v in d['scales'])
    for k in ['events','moods']:
        frames = [i for i,_ in d[k]]
        assert frames==sorted(frames) and 0<=min(frames)<=max(frames)<len(f)
    assert all(q in poses['moods'] for _,q in d['moods'])
    r = matrix(f[:,2:].reshape(len(f),12,3))
    speed = np.degrees(Rotation.from_matrix((r[1:]@r[:-1].transpose(0,1,3,2)).reshape(-1,3,3)).magnitude())
    peaks = speed.reshape(-1,12).max(0)
    errors = []
    for i,key in [(0,'start'),(-1,'end')]:
        if d['name']=='nest' and i==-1:
            continue
        p,m,s = static(d[key])
        actual = dict(zip(names,r[i]))
        actual.update({n:np.eye(3) for n in secondary})
        for n,k,v in d['secondary']:
            actual[n] = axis(k,v[i])@actual[n]
        err = max(np.degrees(Rotation.from_matrix(actual[n]@m[n].T).magnitude()) for n in all_bones)
        errors.append([err,np.linalg.norm(f[i,:2]-p)])
        assert err<=1 and errors[-1][1]<=.5,(key,d[key],errors)
    print(d['name'],len(f),'max speeds',peaks.round(2),'end errors',np.round(errors,4).ravel())
    assert np.all(peaks<=np.array([0,8,8,8,11,13,11,13,11,13,11,13])*(1.5 if d['name']=='swat' else 1))
    return peaks,np.max(errors,axis=0)


def sample(d):
    a = np.array(d['frames'])
    x = np.arange(len(a))
    time = np.minimum(np.arange(int(np.ceil(len(a)*2.5)))*.4,x[-1])
    def continuous(seq):
        return CubicSpline(x,seq)(time)
    rotations = a[:,2:].reshape(len(x),-1,3)
    rot = np.stack([RotationSpline(x,Rotation.from_euler('xyz',q,degrees=True))(time).as_matrix()
                    for q in rotations.transpose(1,0,2)],1)
    frames = np.c_[continuous(a[:,:2]),xyz(rot).reshape(len(time),-1)]
    sampled = dict(d,frames=frames.round(6).tolist(),
        tracks={k:PchipInterpolator(x,v)(time).tolist() for k,v in d['tracks'].items()},
        scales=[[n,continuous(v).tolist()] for n,v in d['scales']],
        secondary=[[n,k,continuous(v).tolist()] for n,k,v in d['secondary']])
    Path(d['name']+'-60.json').write_text(json.dumps(sampled,separators=(',',':')))


def nest():
    take = json.loads(Path('take2.json').read_text())['frames']
    c = Clip('nest',len(take),'stand','curl')
    f = c.f
    c.p = np.array([q['root'][1:] for q in take])
    for n,m in zip(names,matrix([q['xyz'] for q in take]).transpose(1,0,2,3)):
        c.r[n] = m
    # Open a shoe-width channel during the weight transfer. Move the swing leg first,
    # keep the supporting shoe fixed, and then join back onto the original arc.
    for j,n in [(8,'thighL'),(10,'thighR')]:
        delta = (curve(f,(56,0),(60,4),(63,15),(64,16),(66,9),(69,7),(74,0)) if j==8
                 else curve(f,(64,0),(65,-1),(66,-7),(67,-13),(68,-7),(71,0)))
        for i in np.flatnonzero(delta):
            w,p = fk(np.stack([c.r[b][i] for b in names]))
            shoe = p[j+1]+w[j+1]@(np.array([10,8 if j==8 else -8,-30])-heads[j+1])
            y,z = (shoe-p[j])[1:]
            angle = np.arcsin(np.clip((y+delta[i])/np.hypot(y,z),-.98,.98))-np.arctan2(y,-z)
            c.r[n][i] = w[1].T@axis(0,np.degrees(angle))@w[j]
    seat = step(f,102,114)
    up = np.maximum(seat,step(f,76,85)*(1-step(f,95,103)))
    late = step(f,121,141)
    sway = np.sin((f-132)*.31)*step(f,132,139)*np.exp(-np.maximum(0,f-141)/11)
    down = np.array([q['down'] for q in take])
    c.track.update(bedX=np.array([q['bed'] for q in take]),bedVisible=step(f,29,35),
                   gripL=np.array([q['grip'] for q in take]),side=down,prone=down*.6,seated=seat,
                   breath=np.maximum(1-step(f,27,39),step(f,135,146)))
    c.turn('head',1,1.8*sway)
    for b,k,v in [('skirtF',1,-25*up),('skirtL',0,9*up),('skirtR',0,-7*up),
            ('hairC1',1,19*late),('hairR1',1,-45*late),('hairL1',1,14*late),
            ('hairR2',0,21*late+4*sway),('hairL2',0,-14*late-6*sway),
            ('earL',0,-10*late),('earR',0,7*late),('ahoge',0,4*sway),
            ('tail3',2,27*up-33*late),('tail4',2,28*up-36*late)]:
        c.turn(b,k,v)
    c.scale['skirtF'][:,2] += .25*up
    for j in range(1,8):
        follow = step(f,119+j*1.2,137+j*1.2)
        c.turn('tail'+str(j),1,-6*follow+sway*j*.4)
        c.turn('tail'+str(j),2,5*follow)
        drop = step(f,129+j*1.4,149+j*1.4)
        c.turn('tail'+str(j),0,-drop*[0,0,0,0,7,16,22,23][j])
        n = 'tail'+str(j)
        c.aim(n,axis(0,-drop*[0,0,0,0,10,24,32,46][j])@c.world(n))
    c.moods = [(0,'sleepy'),(5,'shut'),(8,'sleepy'),(19,'shut'),(26,'sleepy'),
               (46,'open'),(51,'sleepy'),(116,'shut')]
    c.events = [(48,'grab'),(56,'step'),(66,'step'),(73,'step'),(81,'release'),(86,'enter'),
                (91,'step'),(98,'step'),(114,'sit'),(123,'brace'),(136,'land')]
    c.save()


def reference(name):
    cap = cv2.VideoCapture(str(out.parent/'sleep-ref'/(name+'.mp4')))
    assert cap.get(cv2.CAP_PROP_FPS)==24
    frames = []
    while True:
        ok,im = cap.read()
        if not ok:
            break
        frames.append(im)
    cap.release()
    return np.stack(frames)


def palm_guide(source,keys):
    """Recenter sparse video clicks on the pink palm, ignoring highlights on gold trim."""
    xy = []
    for i,x,y in keys:
        b,g,r = cv2.split(source[i,y-15:y+16,x-15:x+16].astype(np.int16))
        yy,xx = np.where((r>185)&(r-g>10)&(r-g<55)&(b<g+10)&(b>g-25))
        if len(xx)>24:
            x += .6*(np.median(xx)-15)
            y += .6*(np.median(yy)-15)
        xy.append([(x-320)/2,(268-y)/2])
    return np.array(xy)


# Dissociate the initial startle and the slower arm release from the camera clock.
# Each pair is (24 Hz output frame, fitted source frame).
swat_sync = [(0,0),(2,14),(5,24),(9,35),(12,40),(16,46),(19,52),(22,59),
             (29,67),(35,73),(42,80),(48,84),(60,90),(71,95)]


def swat():
    video = reference('1-swat')
    c = Clip('swat',len(video),'prone','prone')
    f = c.f
    ear = curve(f,(10,0),(14,18),(17,-12),(21,9),(25,0))
    c.turn('earR',0,-ear)
    c.turn('earL',0,ear*.35)
    c.turn('ahoge',0,curve(f,(11,0),(16,11),(19,-7),(26,0)))
    rise = step(f,33,50)*(1-step(f,72,85))
    press = curve(f,(10,0),(16,-1.8),(22,0),(40,2),(51,4),(60,3),(66,4),(73,2),
                  (80,-1.2),(85,.4),(95,0))
    c.p[:,1] += press
    c.p[:,0] += curve(f,(11,0),(15,1.2),(24,0),(51,1),(60,-2),(67,1),(73,-2.4),(83,0))
    c.turn('head',0,-14*rise+.18*ear)
    c.turn('head',1,-4*rise-.36*press)
    room = step(f,68,77)*(1-step(f,82,94))
    chest = c.world('chest')
    c.aim('chest',axis(1,-3*rise-18*room)@chest)
    c.turn('head',1,11*room)
    # The video grows a second tail. Use the same seven links for both sweeps.
    h = np.vstack([np.array(actor['heads'][-7:])/actor['px'],[-28,34,2]])
    for j in range(7):
        b = 'tail'+str(j+1)
        time = f-j*.64
        swing = curve(time,(14,0),(19,.54),(22,1),(31,1),(36,.9),(45,0))
        flick = curve(time,(17,0),(21,.8),(24,.25),(28,-.3),(35,.28),(43,0),
                      (49,0),(63,1),(67,.95),(76,0),(82,-.25),(91,0))
        home = c.world(b)[0]
        dx,dy,dz = home@(h[j+1]-h[j])
        az = np.degrees(np.arctan2(dy,dx))
        el = np.degrees(np.arctan2(dz,np.hypot(dx,dy)))
        wave = curve(time,(19,0),(22,22),(27,-29),(32,0),(36,23),(43,0))
        heading = mix(az,[193,225,260,270,284,296,305][j],swing)
        pitch = mix(el,[34,14,4,0,3,5,8][j],swing)+wave*min(1,j*.29)+flick*(6+5*j)
        goal = axis(2,heading)@axis(1,el-pitch)@axis(2,-az)@home
        c.aim(b,goal)
    # Project the posed sleeve and palm onto the measured video guide. The right
    # arm is on screen left. Use a soft elbow prior through the occluded frames.
    keys = [(40,297,279),(43,276,266),(46,261,236),(49,255,216),(52,255,210),
            (55,236,215),(58,226,229),(61,226,229),(64,239,220),(67,245,211),
            (70,231,224),(73,227,237),(76,231,267),(79,249,302),(82,259,304)]
    observed = palm_guide(video,keys)
    samples = [(35,[34,59,20,164])]
    for (i,_,_),goal in zip(keys,observed):
        w,p = fk(np.stack([c.r[n][i] for n in names]))
        shoulder = p[6]
        arc = curve(i,(35,0),(40,.06),(46,.48),(52,.7),(59,1),(62,.96),(66,.69),
                    (72,1),(78,.86),(82,.66),(95,0))
        lift = curve(i,(36,0),(47,.86),(51,1),(60,.65),(66,.99),(72,.49),(80,-.11),(83,0))
        prior = np.array([34-31*lift,59-36*arc,20-58*lift,164-148*arc])
        def residual(a):
            upper = matrix([a[0],0,a[1]])
            fore = matrix([a[2],0,a[3]])
            wrist = shoulder+upper@((heads[7]-heads[6])*[1,1.25,1])
            palm = wrist+fore@(([7.45,-43,31]-heads[7])*[1,1.458,1])
            return np.r_[palm[1:]+c.p[i]-goal,(a-prior)*[.19,.14,.14,.19]]
        sol = least_squares(residual,prior,bounds=([-30,5,-72,5],[49,78,60,182]))
        samples.append((i,sol.x))
    samples += [(87,[34,55,26,106]),(95,[34,59,20,164])]
    a = curve(f,*samples)
    # Clear the cheek in depth before lowering the hand onto the front rim.
    release = step(f,68,73)
    landing = curve(f,(68,[10,24,-34,40]),(72,[15,28,-27,21]),(76,[25,36,16,63]),
                    (80,[41,51,38,106]),(84,[40,58,27,149]),(90,[34,59,20,164]))
    a = mix(a,landing,release[:,None])
    for b,j in [('armR',0),('foreR',2)]:
        c.aim(b,axis(2,a[:,j+1])@axis(0,a[:,j]))
    fast = Clip('swat',72,'prone','prone')
    t = fast.f
    clock = curve(t,*swat_sync)
    ear_time = curve(t,(0,10),(2,14),(4,17),(7,21),(10,25),(71,95))
    tail_time = curve(t,(0,10),(4,14),(10,23),(16,32),(23,48),(35,73),(42,80),(71,95))
    for n,m in c.r.items():
        source = (ear_time if n.startswith('ear') or n=='ahoge' else
                  tail_time if n.startswith('tail') else clock)
        fast.r[n] = RotationSpline(f,Rotation.from_matrix(m))(source).as_matrix()
    # Sweep past the cheek in an arc. Let the elbow drop before the wrist
    # so the mouth of the sleeve never points straight at the camera.
    bend = curve(t,(0,0),(9,0),(11,-26),(13,-39),(14,-40),(16,-33),(21,0),
                 (34,0),(41,-66),(46,-48),(56,0))
    elbow = curve(t,(0,0),(9,0),(11,8),(14,9),(19,0),(35,0),(41,22),(46,22),(56,0))
    fore = fast.world('foreR')
    fast.aim('armR',axis(1,elbow)@fast.world('armR'))
    fast.aim('foreR',axis(1,bend)@fore)
    fast.p = PchipInterpolator(f,c.p)(clock)
    fast.events = [(2,'ear'),(5,'tail'),(10,'lift'),(22,'push'),(35,'push'),(42,'land')]
    fast.save()


def lift_track(video,clicks):
    """Measure the rise of the face against the fixed camera. Clicks are on a
    210 × 168 proxy crop. Recenter each sample on the light skin beside the eyes."""
    anchors = []
    for frame,x,y in clicks:
        u,v = 120+round(x/0.525),30+round(y/0.525)
        b,g,r = cv2.split(video[frame,v-16:v+17,u-26:u+27].astype(float))
        mask = (r>194)&(r-b>9)&(r-g>7)&(g>b-12)&(b>151)
        rows,cols = np.where(mask)
        if len(rows)>48:
            v += .55*(np.median(rows)-16)
        anchors.append((frame,v))
    anchor_y = np.array([y for _,y in anchors])
    return curve(np.arange(len(video)),*zip([t for t,_ in anchors],
            np.clip((anchor_y[0]-anchor_y)/(anchor_y[0]-anchor_y[-1]),0,1)))


def blend_pose(c,progress):
    p,r,s = static(c.end)
    c.p = mix(c.p,p,progress[:,None])
    for name in c.r:
        c.r[name] = spin(c.r[name],r[name],progress)
    for name in scaled:
        c.scale[name] = mix(c.scale[name],s[name],progress[:,None])


def close_fists(seat):
    # For non-curl clips the seat blend also rounds the palms. Keep the .35
    # rim mask transition, closing the fingers before the sleeve faces out.
    return mix(seat,1,step(seat,.35,.55))


def rise(grumpy):
    video = reference('3-grumpy' if grumpy else '4-wake')
    c = Clip('grumpy' if grumpy else 'wake',len(video),'prone','sit')
    f = c.f
    measure = lift_track(video,[(51,96,112),(54,96,110),(60,97,101),(66,99,91),
        (72,101,84),(78,100,75),(84,101,70)] if grumpy else
        [(46,95,110),(48,95,109),(54,98,98),(60,101,84),(66,104,70),(72,108,65)])
    up = .38*measure+.62*step(f,50 if grumpy else 45,85 if grumpy else 72)
    arm = step(f,50 if grumpy else 44,78 if grumpy else 68)
    stretch = np.zeros_like(up) if grumpy else curve(f,(58,0),(64,.35),(74,.84),(83,1),
                     (93,.97),(100,.92),(106,.68),(112,.25),(117,0))
    lean = (curve(f,(0,0),(11,0),(15,-2),(25,3),(33,2),(39,-3),(45,0),(57,2),
        (68,-4),(78,4),(87,-2),(97,0),(105,-8),(111,-7),(119,0)) if grumpy else
        curve(f,(0,0),(12,2),(26,-3),(38,-1),(50,1),(61,-4),(70,0),(83,-6),
              (91,-7),(100,-4),(109,1),(114,3),(119,0)))
    nod = (curve(f,(0,0),(10,0),(15,5),(23,-4),(30,-3),(39,9),(48,2),(58,3),
           (68,14),(76,11),(85,2),(93,5),(101,2),(107,-5),(114,-4),(119,0))
           if grumpy else curve(f,(0,0),(15,0),(22,-4),(32,-4),(47,1),(58,4),
            (67,1),(77,-6),(91,-9),(102,-5),(112,6),(119,0)))
    # With no independent eyelid layer, turn far enough to hide the far slit.
    yaw = (curve(f,(0,0),(9,0),(17,32),(22,51),(28,50),(40,0),(52,-5),(69,3),
          (84,0),(97,-3),(106,34),(111,35),(119,0)) if grumpy else
          curve(f,(0,0),(16,1),(28,-5),(44,-2),(64,2),(83,9),(100,6),(119,0)))
    head = c.world('head')
    blend_pose(c,up)
    c.track.update(prone=1-up,seated=close_fists(up),breath=1-.8*4*up*(1-up))
    c.p[:,0] += .30*lean
    c.p[:,1] += (curve(f,(0,0),(10,0),(14,-2),(23,2),(39,-1),(50,0),(61,2),(72,-2),
                    (82,1),(91,0),(105,1),(119,0)) if grumpy else
                curve(f,(0,0),(15,-1),(23,1),(46,0),(57,2),(67,0),(83,4),(98,3),
                      (112,-1.2),(119,0)))
    c.turn('chest',0,.28*lean)
    c.aim('head',axis(2,yaw)@axis(1,nod)@axis(0,lean)@spin(head,np.eye(3),up))
    if grumpy:
        # Keep the back locks trailing while the head turns to look out.
        glance = step(f,10,21)*(1-step(f,28,41))
        for lock in ['hairL1','hairC1']:
            c.aim(lock,axis(2,-34*glance)@c.world(lock))
    # Keep the hands in front as the chest unrolls. Uncross the forearms
    # before lifting them, then leave the wrists behind on the descent.
    for s,k in [(1,'L'),(-1,'R')]:
        lag = np.interp(f-1.3,f,stretch)
        upper = mix(-18 if s>0 else 34,-49*s,arm)+s*111*stretch
        elbow = mix(28 if s>0 else 20,-45*s,arm)+s*117*lag
        lateral = mix(-54 if s>0 else 59,-61*s,arm)+s*57*stretch
        fore = mix(-217 if s>0 else 164,-88*s,arm)+s*72*lag
        c.aim('arm'+k,axis(2,lateral)@axis(0,upper))
        c.aim('fore'+k,axis(2,fore)@axis(0,elbow))
        c.scale['arm'+k][:,1] += .48*stretch
        c.scale['fore'+k][:,1] += .42*stretch
        ear = (curve(f,(9,0),(14,19),(19,13),(32,10),(46,17),(69,10),(83,-4),
                (90,8),(103,14),(109,-7),(119,0)) if grumpy else
               curve(f,(1,0),(8,8),(13,-15),(18,-7),(27,0),(66,-5),(76,11),(101,9),(119,0)))
        c.turn('ear'+k,0,s*ear)
        c.turn('hair'+k+'2',0,s*(stretch*10+6*np.sin(f*.32)*up*(1-up)))
    c.turn('ahoge',0,-lean*1.6)
    tail = ([(7,0),(18,1),(26,.6),(34,-.45),(43,0),(61,.2),(70,.75),(78,.6),
             (87,.05),(98,-.46),(105,.4),(113,0)] if grumpy else
            [(2,0),(17,.66),(25,1),(35,.7),(46,.1),(55,-.24),(63,.55),(71,.15),
             (83,-.22),(91,-.5),(99,.12),(108,.28),(114,0)])
    for j in range(7):
        n = 'tail'+str(j+1)
        wave = curve(f-j*.76,*tail)
        c.aim(n,axis(0,(6+j*3.7)*wave)@c.world(n) if j==0 else
              axis(0,4*wave)@c.world(n))
    if grumpy:
        c.moods = [(0,'shut'),(18,'annoyed'),(34,'shut'),(46,'sleepy'),(58,'annoyed'),(87,'sulk')]
        c.events = [(12,'ear'),(18,'glare'),(34,'blink'),(46,'look'),(55,'brace'),
                    (84,'sit'),(87,'sulk'),(105,'turn')]
    else:
        c.moods = [(0,'shut'),(16,'sleepy'),(21,'smile'),(32,'shut'),(34,'smile'),
                   (44,'shut'),(46,'smile'),(69,'shut'),(76,'yawn'),(105,'happy'),(115,'smile')]
        c.events = [(12,'ear'),(18,'look'),(32,'blink'),(44,'blink'),(50,'brace'),
                    (61,'stretch'),(72,'sit'),(76,'yawn'),(105,'relax')]
    c.save()


def roll(name):
    _,origin,end = name.split('-')
    # Frames 24–95 include the tuck, rise, weight transfer, landing and tail rebound.
    video = reference('2-roll')[24:]
    c = Clip(name,len(video),origin,end)
    f = c.f
    h = lift_track(video,[(12,87,115),(18,92,103),(24,97,88),(30,105,85)])
    down = lift_track(video,[(30,105,85),(36,124,96),(42,141,108),(48,142,111)])
    # Slow the fast rise and cushion impact to fit the local angular speed budget.
    a = .85*step(f,5,31)+.15*h
    b = .86*step(f,31,58)+.14*down
    pivot = a-b
    source,middle,target = [static(k) for k in (origin,'sit',end)]
    p0,r0,s0 = source
    p1,r1,s1 = middle
    p2,r2,s2 = target
    def pose_tracks(k):
        return {'side':[1,0,0,0],'prone':[0,1,0,0],'curl':[1,.6,1,4],'sit':[0,0,1,0]}[k]
    t0,t1,t2 = [np.array(pose_tracks(k)) for k in (origin,'sit',end)]
    tracks = mix(mix(t0,t1,a[:,None]),t2,b[:,None])
    c.track.update(zip(['side','prone','seated','bedX'],tracks.T))
    if 'curl' not in (origin,end):
        c.track['seated'] = close_fists(c.track['seated'])
    c.track['breath'] = 1-.85*pivot
    c.p = mix(mix(p0,p1,a[:,None]),p2,b[:,None])
    c.p[:,0] += curve(f,(0,0),(9,2),(17,-2),(24,-6),(30,0),(39,7),(50,2),(61,0))
    c.p[:,1] += curve(f,(0,0),(10,-1.2),(15,-2),(25,1),(31,3),(40,0),(51,-3),(57,.7),(67,0))
    for n in scaled:
        c.scale[n] = mix(mix(s0[n],s1[n],a[:,None]),s2[n],b[:,None])
    for n in c.r:
        early,late = a,b
        if n.startswith('tail'):
            lag = 2+int(n[-1])*1.22
            early,late = np.interp(f-lag,f,a),np.interp(f-lag,f,b)
        c.r[n] = spin(spin(r0[n],r1[n],early),r2[n],late)
    # Tuck her chin into the sleeve and let the shoulders lead the hips.
    lean = curve(f,(0,0),(11,2),(19,8),(25,5),(31,-5),(39,-21),(46,-18),
                 (54,2),(60,-2),(67,0))
    # The leftward return rolls back into the sleeve. The other two
    # travel over the opposite shoulder with a deeper dip on the way down.
    direction = -1 if end=='side' else 1
    lean *= direction
    lean += {'curl':5,'prone':-8,'side':-4}[origin]*pivot
    c.p[:,1] -= (3 if origin=='side' else 4)*pivot
    c.p[:,0] += direction*curve(f,(0,0),(20,-2),(32,3),(41,7),(52,0))
    c.turn('chest',0,.67*lean)
    c.turn('chest',2,direction*curve(f,(0,0),(18,-5),(32,10),(41,13),(53,0)))
    c.turn('head',0,.65*lean)
    c.turn('head',1,curve(f,(0,0),(11,9),(18,10),(31,2),(43,8),(52,6),(64,0)))
    c.turn('head',2,direction*curve(f,(0,0),(15,-6),(29,2),(39,12),(53,3),(64,0)))
    for s,k in [(1,'L'),(-1,'R')]:
        c.turn('ear'+k,0,s*curve(f,(0,0),(11,12),(30,3),(45,9),(53,-5),(64,0)))
        c.turn('hair'+k+'2',0,-lean*.36)
        fold = step(f,9,28)*(1-step(f,32,53))
        c.turn('arm'+k,0,s*38*fold)
        c.turn('fore'+k,0,s*47*fold)
        if 'curl' in (origin,end):
            # The curl style has open hands. Fold the elbow towards the sleeve
            # instead of using the grip track, which would drag the bed.
            n = 'fore'+k
            tilt = step(f,6,22)*(1-step(f,40,56))
            if end=='prone' and s<0:
                bend = curve(f,(0,0),(6,0),(22,43),(36,53),(45,37),(56,0))
                turn = curve(f,(0,0),(6,0),(23,-24),(31,-9),(41,30),(56,0))
            else:
                bend = (-14 if end=='curl' and s>0 else 19)*tilt
                turn = (-73 if s>0 else -64)*tilt
            c.aim(n,axis(2,turn)@axis(1,bend)@c.world(n))
        elif k=='L':
            # Slide this sleeve under the cheek on its side as the fist opens.
            edge = step(f,48,55)*(1-step(f,60,68))
            c.aim('foreL',axis(2,-15*edge)@c.world('foreL'))
    # Keep the tuft outside the knees during the pivot, curl it back last.
    h = np.vstack([np.array(actor['heads'][-7:])/actor['px'],[-28,34,2]])
    goal = {}
    for j in range(7):
        n = 'tail'+str(j+1)
        heading = [154,128,108,91,72,55,42][j]
        pitch = [27,39,34,20,16,6,-5][j]
        u,v,w = h[j+1]-h[j]
        az,el = np.degrees([np.arctan2(v,u),np.arctan2(w,np.hypot(u,v))])
        wave = curve(f-j*.73,(0,0),(17,8),(28,4),(42,-6),(51,-9),(57,13),(63,-4),(66,0))
        weight = step(f,5+j,25+j)*(1-step(f,38+j,59+j))
        m = axis(2,heading)@axis(1,el-pitch-wave)@axis(2,-az)
        goal[n] = spin(c.world(n),m,weight)
    for n,m in goal.items():
        c.aim(n,m)
    c.events = [(9,'tuck'),(16,'brace'),(30,'roll'),(51,'land'),(61,'tail'),(66,'relax')]
    c.save()


if __name__=='__main__':
    for name in sys.argv[1:]:
        if name.startswith('roll-'):
            roll(name)
        else:
            {'nest':nest,'swat':swat,'grumpy':lambda:rise(True),'wake':lambda:rise(False)}[name]()
