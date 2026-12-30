"""Second take. Solve in camera dots at 24 Hz. Resample rotations on SO(3)."""
import json
import sys
from pathlib import Path

import numpy as np
from scipy.interpolate import CubicSpline, PchipInterpolator
from scipy.spatial.transform import Rotation, RotationSpline
import torch
import torch.nn.functional as F

from motion import select_device
from vision import names, heads, parents, start

n = 180
f = np.arange(n)
first = json.loads(Path('fit.json').read_text())['frames']
a0 = np.array([x['xyz'] for x in first])
p0 = np.array([x['root'][1:] for x in first])
video = np.load('tracks.npz')
plant = [(0,0,31),(1,0,33),(0,38,55),(1,56,64),(0,66,69),(1,73,81)]
# Spend three extra samples on the transfer, then hold the seat before loading the arm.
def curve(*points):
    return PchipInterpolator(*zip(*points),extrapolate=False)(np.clip(f,points[0][0],points[-1][0]))


def step(a,b):
    u = ((f-a)/(b-a)).clip(0,1)
    return u*u*(3-2*u)


def mix(a,b,w):
    return a+(b-a)*w.reshape((-1,)+(1,)*(a.ndim-1))


clock = curve((0,0),(74,74),(79,79),(84,82),(91,88),(104,101),(114,111),
              (118,112),(133,119),(148,130),(164,143))
obs = PchipInterpolator(np.arange(144),(video['targets']-video['center'])/
                        [video['scale'],-video['scale']])(clock)
grasp = step(43,48)*(1-step(80,85))
settle = step(114,135)
head = step(120,136)
support = step(108,119)
limb = step(111,131)


def guide():
    a = CubicSpline(np.arange(144),a0)(np.minimum(clock,101))
    p = CubicSpline(np.arange(144),p0)(np.minimum(clock,101))
    # Doze, hesitate, then perk up. Keep the shoes planted.
    still = 1-step(26,34)
    nod = curve((0,0),(8,4),(15,5),(23,12),(26,11),(30,-3),(35,0))
    a = mix(a,np.tile(start,(n,1,1)),still)
    a[:,3,1] += nod
    a[:,3,0] += 2*np.sin(f*.21)*still
    a[:,2,0] += 2*np.sin(f*.165)*still
    p[:,0] += 1.1*np.sin(f*.16)*still
    # Stagger the visible leading and trailing feet. Flex first, reach, then plant.
    for j,s in [(8,1),(10,-1)]:
        u = f if j==8 else f-6
        def leg(*pairs):
            return PchipInterpolator(*zip(*pairs))(u.clip(pairs[0][0],pairs[-1][0]))
        blend = step(72,81) if j==8 else step(78,86)
        thigh = np.stack([leg((77,4),(83,26),(89,23),(95,7),(106,4))*s,
                          leg((76,-18),(84,-49),(91,-30),(99,-27),(108,-54)),
                          leg((78,2),(87,12),(97,1))*s],1)
        shin = np.stack([leg((78,0),(86,3),(91,-5),(105,-2))*s,
                         leg((76,43),(84,95),(91,48),(99,57),(108,97)),np.zeros(n)],1)
        a[:,j] = mix(a[:,j],thigh,blend)
        a[:,j+1] = mix(a[:,j+1],shin,blend)
    # Coordinates from the observed sideways displacement, without a 90-degree roll.
    p = mix(p,obs[:,1]-[0,9.7],step(101,111))
    for j,target,w in [(1,[35,22,-18],settle),(2,[23,4,2],step(116,132)),
                       (3,[-31,-5,20],head),(4,[-83,-25,-49],limb),
                       (5,[-14,14,-60],limb),(6,[27,4,35],support),(7,[24,6,18],support),
                       (8,[5,-65,-10],settle),(10,[-6,-72,-18],settle),
                       (9,[2,105,3],settle),(11,[0,113,5],settle)]:
        a[:,j] = mix(a[:,j],np.array(target),w)
    return a,p


def mat(q):
    x,y,z = q.sin().unbind(-1)
    a,b,c = q.cos().unbind(-1)
    return torch.stack((b*c,x*y*c-a*z,a*y*c+x*z,b*z,x*y*z+a*c,a*y*z-x*c,
                        -y,x*b,a*b),-1).reshape(n,-1,3,3)


def optimize():
    device = select_device()
    def t(x):
        return torch.as_tensor(x,dtype=torch.float32,device=device)
    A,P = guide()
    H = t(heads)
    ref = t(np.radians(A))
    init = t(P)
    q = ref.clone().requires_grad_()
    r = init.clone().requires_grad_()
    joints = [3,1,5,7,9,11,9,11]
    d = t([[26,0,50],[7,0,9.7],[7.45,43,31],[7.45,-43,31],
           [10,8,-26],[10,-8,-26],[10,8,-30],[10,-8,-30]])-H[joints]

    def forward(angles,root):
        m = mat(angles)
        W,L = [],[]
        for j,parent in enumerate(parents):
            W.append(m[:,j] if parent<0 else W[parent]@m[:,j])
            L.append(H[j]+F.pad(root,(1,0)) if parent<0 else L[parent]+W[parent]@(H[j]-H[parent]))
        W,L = torch.stack(W,1),torch.stack(L,1)
        return W,L,(W[:,joints]@d[...,None]).squeeze(-1)+L[:,joints]

    targets = obs.copy()
    targets[:,0,1] -= 2.7*step(125,137)
    # First prop the right palm, then let the other hand tuck in at the cheek.
    targets[:,3,0] = mix(targets[:,3,0],curve((113,11),(118,-7),(123,-21),(135,-22)),step(113,118))
    targets[:,3,1] = mix(targets[:,3,1],np.full(n,-2.),step(113,118))
    targets[:,2,1] -= 1.6*settle
    weights = np.tile([.5,.45,.15,.15,0.,0.],(n,1))
    weights[:32] = 0
    weights[:,0] += settle*.65
    weights[:,2] += .6*step(101,111)
    weights[:,3] += 1.6*step(103,112)+1.6*step(118,123)
    weights[:,2] *= (1-grasp)
    anchors = []
    for s,a,b in plant:
        w = step(a-5,a)*(1-step(b,b+5))
        goal = [np.median(obs[a:b+1,4+s,0]), -30 if not a else -29.35]
        anchors.append((s,t(w),t(goal)))
    # Lift *through* the rim rather than sliding the knee behind the skirt.
    footpath = np.stack([np.stack([curve((76,-28),(81,-35),(86,-26),(92,-10),(99,0)),
        curve((76,-23),(81,-14),(85,5),(88,4),(94,-8),(99,-15))],1),
        np.stack([curve((81,-51),(87,-62),(92,-44),(98,-19),(104,-4)),
        curve((81,-29),(86,-13),(91,4),(94,3),(100,-10),(104,-16))],1)],1)
    swing = t(np.stack([step(73,82)*(1-step(94,102)),step(81,89)*(1-step(98,106))],1))
    shoe = t(footpath)
    goal = t(targets)
    track = t(weights)
    prior = np.tile([0.,204,170,126,85,57,85,57,79,47,79,47],(n,1))
    prior[:31]*=3
    prior[:,1:8]*=(1-.82*step(103,115))[:,None]
    # Keep drag timing; regularize curvature at the releases and during descent.
    gain = t(prior)
    centre = t(.64+2.5*(1-step(98,111)))
    face = t([25,10,-7])
    limits = t(np.radians([360,6.4,6.4,6.4,8.4,10,8.4,10,8,10,8,10]))
    lean = t(settle)
    reach = t(grasp)
    bed = PchipInterpolator(np.arange(144),video['bed']/2-160)(clock)
    seam = t(np.c_[bed-50,np.full(n,19)])
    solver = torch.optim.Adam([dict(params=[q],lr=.011),dict(params=[r],lr=.105)])
    for it in range(360):
        if it in (180,280,330):
            for g in solver.param_groups:
                g['lr'] *= .35
        solver.zero_grad()
        W,L,xyz = forward(q,r)
        uv = xyz[...,1:]
        soles = uv[:,6:]
        loss = (gain*(q-ref).square().sum(-1)).sum()+(centre*(r-init).square().sum(-1)).sum()
        loss += (track*(uv[:,:6]-goal).square().sum(-1)).sum()
        loss += (swing*(soles-shoe).square().sum(-1)).sum()
        loss += (reach*1.6*(uv[:,2]-seam).square().sum(-1)).sum()
        loss += 22*F.relu(-29.8-soles[:84,:,1]).square().sum()
        for s,w,target in anchors:
            loss += (w*(26*(soles[:,s]-target).square().sum(-1)+
                      1.1*(xyz[:,s+6,0]-10).square()+160*W[:,9+2*s,1,2].square())).sum()
        loss += 2000*F.relu(-q[:,9::2,1]).square().sum()
        loss += 3*F.relu(12-(xyz[:,2:4]-L[:,2:3]).norm(dim=-1)).square().sum()
        loss += 2*F.relu(20-(xyz[:,2:4]-(L[:,3]+W[:,3,:,2]*15)[:,None]).norm(dim=-1)).square().sum()
        # Preserve the gaze and ear line seen in the source as the torso tips forward.
        eye = mat(torch.deg2rad(face).expand(n,1,3))[:,0]
        loss += (lean*100*(W[:,3]-eye).square().sum((1,2))).sum()
        loss += 16*q.diff(dim=0).square().sum()+1400*q.diff(n=2,dim=0).square().sum()
        loss += 7*r.diff(n=2,dim=0).square().sum()
        loss += .95*uv[:,:6].diff(n=2,dim=0).square().sum()
        loss += 24000*F.relu(q.diff(dim=0).norm(dim=-1)-limits).square().sum()
        loss.backward()
        q.grad[:,0] = 0
        solver.step()
        if it in (0,180,359):
            print(it,loss.item()/n)
    a = torch.rad2deg(q).detach().cpu().numpy()
    p = r.detach().cpu().numpy()
    # Continue the action beyond first cheek contact, then hand over to sleep breathing.
    sink = curve((132,0),(139,-1.55),(144,-.6),(151,-1.05))
    p[:,1] += sink
    a[:,3,0] += curve((129,0),(137,2.2),(144,-.75),(151,0))
    # Re-evaluate the exported transforms, including the final rebound.
    with torch.no_grad():
        _,_,xyz = forward(torch.deg2rad(t(a)),t(p))
    palm = xyz[:,2,1].cpu().numpy()
    # Use the last release velocity to coast to rest. The video jumps 26 dots here.
    bed[48:81] = palm[48:81]+50
    bed[:48] = PchipInterpolator([0,30,36,42,46,48,49], [bed[0],bed[30],bed[36],bed[42],
                               bed[48]+3,bed[48],bed[49]])(f[:48])
    bed[81:] = PchipInterpolator([79,80,85,92,179],
                                 [bed[79],bed[80],bed[80]*.54,4,4])(f[81:])
    packed = dict(bones=names,fps=24,frames=[
        dict(t=round(i/24,6),xyz=a[i].round(5).tolist(),root=[0,*p[i].tolist()],bed=float(bed[i]),
             source=float(clock[i]),grip=float(grasp[i]),down=float(settle[i]),
             contact=['foot'+'LR'[s] for s,l,h in plant if l<=i<=h]) for i in f])
    Path('take2.json').write_text(json.dumps(packed,separators=(',',':')))
    np.save('points2.npy',xyz.detach().cpu().numpy())
    print('peak GPU MiB',torch.cuda.max_memory_reserved()/2**20)


def speeds(angles):
    out = []
    for seq in angles.transpose(1,0,2):
        rot = Rotation.from_euler('xyz',seq,degrees=True)
        out.append(np.degrees((rot[:-1].inv()*rot[1:]).magnitude()))
    return np.array(out).T


def resample(rates):
    data = json.loads(Path('take2.json').read_text())['frames']
    angles = np.array([v['xyz'] for v in data])
    coords = np.array([[*v['root'][1:],v['bed'],v['grip'],v['down']] for v in data])
    time = f/24
    space = CubicSpline(time,coords)
    curves = [RotationSpline(time,Rotation.from_euler('xyz',a,degrees=True)) for a in angles.transpose(1,0,2)]
    for fps in rates:
        t = np.arange(round(n*fps/24))/fps
        a = np.stack([c(t).as_euler('xyz',degrees=True) for c in curves],1)
        xyz = space(t)
        rows = [[*p,*v.ravel()] for p,v in zip(xyz,a)]
        Path(f'samples{fps}.json').write_text(json.dumps(rows,separators=(',',':')))
    for a in [a0,angles]:
        v = speeds(a)
        print('max deg',v.max(0).round(2),'at',v.argmax(0)+1)
    print('last pose',angles[-1].round(1),coords[-1])
    print('at seat',np.load('points2.npy')[114,:4,1:],obs[114,:4])


if __name__=='__main__':
    if 'solve' in sys.argv:
        optimize()
    resample([int(r) for r in sys.argv[1:] if r.isdigit()] or [16,24,30,60])
