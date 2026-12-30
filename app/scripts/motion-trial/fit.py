"""Batch inverse kinematics with optical flow, semantic distance fields and contact constraints."""
import json
import time
from pathlib import Path

import cv2
import numpy as np
from scipy.spatial.transform import Rotation, Slerp
import torch
import torch.nn.functional as F

from motion import export, select_device
from vision import (N, frames, names, parents, heads, bind, start, pts, weights, indices, parts, video)

device = select_device()
tracks = np.load('tracks.npz')
targets = tracks['targets']
scale = float(tracks['scale'])
center = tracks['center']
# Ground contact intervals, including the two brief changes of support in the pull.
stance = [(0,0,31),(1,0,33),(0,38,55),(1,56,64),(0,66,69),(1,73,81)]
grip = slice(48,82)


def swing_height(s):
    spans = ([(31,38,4),(55,66,6),(69,82,7)] if s==0 else [(33,56,7),(64,73,5)])
    height = np.zeros(N)
    for a,b,h in spans:
        phase = ((frames-a)/(b-a)).clip(0,1)
        height += h*np.minimum(1,np.sin(np.pi*phase)*1.7)
    return height


def t(a):
    return torch.as_tensor(a,device=device,dtype=torch.float32)


def ramp(*pairs):
    return np.interp(frames,*zip(*pairs))


def initial_pose():
    # Read the existing rig's relaxed curl as the occluded endpoint prior.
    end = bind.copy()
    for n,k,d,*_ in json.loads(Path('rest.json').read_text())['pose']['turns']:
        if n in names:
            j = names.index(n)
            end[j] = Rotation.from_euler('xyz'[k],d,degrees=True).as_matrix() @ end[j]
    curl = Rotation.from_matrix(end).as_euler('xyz',degrees=True)
    curl[[9,11]] = [0,107,0]
    curl[4] = [curl[4,0]-180,-180-curl[4,1],curl[4,2]+180]
    # Rest the upper sleeve lower on the cushion instead of across the eyelids.
    curl[5,0] -= 18
    a = np.tile(start,(N,1,1))
    lean = np.degrees(np.arctan2(targets[:,1,0]-targets[:,0,0],targets[:,1,1]-targets[:,0,1]))
    lean = lean.clip(-25,15)
    reach = ramp((31,0),(39,.8),(45,1),(81,1),(86,0))
    sit = ramp((100,0),(108,.5),(111,1),(114,.9),(118,0))
    side = ramp((110,0),(112,.14),(114,.68),(117,.94),(122,1))
    a[:,1,0] = lean*.64
    a[:,2,0] = lean*.42
    a[:,3,0] = -lean*.13
    a[:,4,0] += reach*48
    a[:,4,2] = -10*reach-37*sit
    a[:,5,2] = -15*sit
    a[:,6,2] = 39*sit
    a[:,7,2] = 20*sit
    for s in (0,1):
        j = 8+2*s
        lift = ramp((79+s*3,0),(84+s*5,1),(90+s*3,.66),(100,.54),(110,.95))
        step = np.sqrt(swing_height(s)/7)
        a[:,j,1] = -lift*60-9*sit-2-19*step
        a[:,j+1,1] = lift*89+4+43*step
        a[:,j,0] = -lean*.56
    return (a*(1-side[:,None,None])+curl*side[:,None,None]), side


def fields():
    result = []
    for i,(im,m) in enumerate(zip(video(),tracks['masks'])):
        b,g,r = cv2.split(im.astype(np.int16))
        y,x = np.ogrid[:360,:640]
        def near(j,radius):
            return (x-targets[i,j,0])**2+(y-targets[i,j,1])**2 < radius**2
        white = (g>184) & (b>184)
        purple = (b-g>17) & (b>135)
        dark = (r<116) & (g<102)
        classes = [m,near(0,86)&(purple | (r>215)),
                   near(1,61)&(white | purple),near(1,61)&dark,
                   (near(4,44)|near(5,44))&white,(near(4,21)|near(5,21))&dark,
                   (near(2,18)|near(3,18))&(r>172)&(r-g>4)]
        ds = []
        for c in classes:
            segment = cv2.resize((m & c).astype('uint8'),(320,180),interpolation=cv2.INTER_NEAREST)
            dist = cv2.distanceTransform(1-segment,cv2.DIST_L2,3)
            ds.append(np.minimum(dist,16) if segment.any() else np.zeros_like(dist))
        result.append(ds)
    return t(np.stack(result))


def matrices(angles):
    x,y,z = angles.sin().unbind(-1)
    a,b,c = angles.cos().unbind(-1)
    return torch.stack((b*c, x*y*c-a*z, a*y*c+x*z,
                        b*z, x*y*z+a*c, a*y*z-x*c,
                        -y, x*b, a*b),-1).view(N,-1,3,3)


def rest_wrist(angles,side):
    # The wrist disappears behind the cheek. Aim the cuff across the pillow.
    target = Rotation.from_euler('xyz',[-27,0,-168],degrees=True)
    for i in np.flatnonzero(side):
        local = Rotation.from_euler('xyz',angles[i],degrees=True)
        arm = local[1]*local[2]*local[4]
        blend = Slerp([0,1],Rotation.concatenate([arm*local[5],target]))
        angles[i,5] = (arm.inv()*blend(side[i])).as_euler('xyz',degrees=True)


def optimize():
    prior,side = initial_pose()
    desired = (targets-center)/[scale,-scale]
    roll = (desired[:,1]-[0,9.7])
    H = t(heads)
    init = t(np.radians(prior))
    delta = torch.zeros_like(init,requires_grad=True)
    root = t(roll).requires_grad_()
    joints = [3,1,5,7,9,11,9,11]
    local = t([[26,0,50],[7,0,9.7],[7.45,43,31],[7.45,-43,31],
               [10,8,-26],[10,-8,-26],[10,8,-30],[10,-8,-30]])-H[joints]
    obs = t(desired)
    grip_target = t(np.c_[(tracks['bed']/2-160)-50,np.full(N,19)])
    trust = np.ones((N,6))
    trust[:,0] = 3
    trust[:,1] = 2.6
    trust[81:,4] = 0
    trust[88:,5] = 0
    trust[66:73,4:] *= .35
    trust[105:,2:4] *= .25
    trust[grip,2] = 0
    trust = t(trust)
    visible = t((1-side[:,None]))
    # Seed first-frame surface vertices and add distributed samples for silhouette/colour.
    ids = tracks['ids']
    select = np.where(np.isin(parts,[2,3,7,8,9,10,12,13,14,15,18]))[0]
    ids = np.r_[ids,np.random.default_rng(15).choice(select,720,replace=False)]
    B = torch.as_tensor(indices[ids],device=device)
    d = t(pts[ids,None]-heads[indices[ids]])
    w = t(weights[ids])
    path = t((tracks['path']-center)/[scale,-scale])
    ok = tracks['valid'].copy()
    ok[81:,parts[tracks['ids']]==14] = False
    ok[111:] = False
    ok = t(ok)
    category = np.zeros(len(ids),int)
    for k,keys in enumerate(([2,3,7,8],[9,12,13],[10],[14],[15],[18]),1):
        category[np.isin(parts[ids],keys)] = k
    category[(parts[ids]==14)&(pts[ids,2]<-22)] = 5
    category = torch.as_tensor(category,device=device).expand(N,1,-1)
    field = fields()
    screen = t([scale/320,-scale/180])
    bias = t(center/[320,180]-1)
    # Tight depth-axis bounds keep the visible shoulders attached. Permit a tucked endpoint.
    bounds = t(np.radians([[0,0,0],[9,5,8],[10,6,8],[12,9,12],
               [31,15,26],[37,13,42],[35,15,30],[40,15,45],
               [38,48,20],[12,62,14],[38,48,20],[12,62,14]]))
    bounds = bounds*(1-.99*t(side[:,None,None]))
    bounds[:1]=0
    sol = torch.optim.Adam([dict(params=[delta],lr=.033),dict(params=[root],lr=.28)])
    floor = t(-29.6+np.stack([swing_height(s) for s in (0,1)],1))
    anchor = []
    for s,a,b in stance:
        goal = t([np.median(desired[a:b+1,4+s,0]),-30 if a==0 else -29.45])
        anchor.append((s,slice(a,b+1),goal))
    knee_floor = t(np.radians(np.array([[-360,0 if i in (9,11) else -360,-360] for i in range(12)])))
    foot_clearance = t(np.stack([np.interp(frames,[79,83,86,91],[-31,2,2,-23]),
                                 np.interp(frames,[81,87,90,96],[-31,2,2,-23])],1))
    prior_strength = t([0,120,98,65,23,15,22,14,12,6,12,6])[None,:,None]
    for it in range(280):
        if it in (155,230,265):
            for g in sol.param_groups:
                g['lr'] *= .42
        sol.zero_grad()
        change = bounds*delta.tanh()
        ang = torch.maximum(init+change,knee_floor)
        R = matrices(ang)
        world,origins = [],[]
        for j,p in enumerate(parents):
            world.append(R[:,j] if p<0 else world[p]@R[:,j])
            origins.append(H[j]+F.pad(root,(1,0)) if p<0 else origins[p]+world[p]@(H[j]-H[p]))
        W = torch.stack(world,1)
        P = torch.stack(origins,1)
        xyz = (W[:,joints] @ local[...,None]).squeeze(-1) + P[:,joints]
        mark = xyz[...,1:]
        soles = mark[:,6:]
        mesh = (((W[:,B] @ d[...,None]).squeeze(-1)+P[:,B])*w[None,:,:,None]).sum(2)
        uv = mesh[:,:,1:]
        # Robust reprojection, visible-track loss and one-sided semantic chamfer.
        err = mark[:,:6]-obs
        key = (trust*(torch.sqrt(err.square().sum(2)+16)-4)).sum(1)
        match = (((uv[:,:path.shape[1]]-path).square().sum(2)+9).sqrt()-3)
        flow = (ok*match).sum(1)/ok.sum(1).clamp_min(40)
        grid = (uv*screen+bias)[:,:,None,:]
        dist = F.grid_sample(field,grid,padding_mode='border',align_corners=False).squeeze(-1)
        color = dist.gather(1,category).squeeze(1)
        region = ((dist[:,0]+.43*color)*visible).mean(1)
        penalty = (change.square()*prior_strength).sum((1,2))
        # Limit reverse knee bending and keep hands outside head/chest capsules.
        penalty += 180*F.relu(-ang[:,8::2,1]-.84).square().sum(1)*visible[:,0]
        penalty += 55*F.relu(-ang[:,8::2,1]-.62).square().sum(1)*visible[:,0]
        face = P[:,3]+W[:,3,:,2]*16
        gap = torch.linalg.vector_norm(xyz[:,2:4]-face[:,None],dim=-1)
        torso = torch.linalg.vector_norm(xyz[:,2:4]-P[:,2:3],dim=-1)
        penalty += (F.relu(24-gap).square()+F.relu(12-torso).square()).sum(1)
        loss = (key+1.75*flow+2.3*region+penalty).sum()
        loss += 1000*ang.diff(n=2,dim=0).square().sum()+2.5*root.diff(n=2,dim=0).square().sum()
        loss += 6*ang.diff(dim=0).square().sum()
        loss += 28*F.relu(floor[32:]-soles[32:,:,1]).square().sum()
        loss += (root[0].square().sum()*100)
        loss += 2*(root[118:,1]+1.5).square().sum()
        loss += .08*(change[:82,8::2,1]*40).square().sum()
        loss += 55*(change[:82,9::2,1]).square().sum()
        loss += 45*F.relu(ang[:82,8,0]-ang[:82,10,0]-.75).square().sum()
        clean = min(1,max(0,(it-85)/90))
        if it>=85:
            for s,sl,goal in anchor:
                loss += (clean*40)*(soles[sl,s]-goal).square().sum()
                # With depth unobserved, prefer support near the pelvis in depth.
                loss += (clean*2+.08)*(xyz[sl,6+s,0]-10).square().sum()
                balance = .44*P[sl,3,0]+.56*P[sl,1,0]
                loss += .3*(xyz[sl,6+s,0]-balance).square().sum()
                loss += 400*W[sl,9+2*s,1,2].square().sum()
            loss += clean*6*(mark[grip,2]-grip_target[grip]).square().sum()
            loss += clean*4*F.relu(foot_clearance[:96]-soles[:96,:,1]).square().sum()
        loss.backward()
        sol.step()
        if it in (0,85,185,279):
            print(it,float(loss.detach())/N, 'fit err',float(key.detach().mean()))
    angles = torch.rad2deg(ang).detach().cpu().numpy()
    offset = root.detach().cpu().numpy()
    tags = [[] for _ in frames]
    for s,a,b in stance:
        for i in range(a,b+1):
            tags[i].append('foot'+'LR'[s])
    for i in frames[grip]:
        tags[i].append('handL')
    for i in frames[105:]:
        tags[i].append('cushion')
    # Attach the backward-solved nest to the palm using integer raster coordinates.
    bed = tracks['bed'].copy()
    palm_x = xyz[grip,2,1].detach().cpu().numpy()
    bed[grip] = 2*(160+50+palm_x+np.rint(offset[grip,0])-offset[grip,0])
    rest_wrist(angles,side)
    export('fit',angles,np.c_[np.zeros(N),offset],bed,tags)
    np.save('landmarks.npy',xyz.detach().cpu().numpy())


if __name__=='__main__':
    then = time.monotonic()
    optimize()
    print('seconds',time.monotonic()-then,'peak MB',torch.cuda.max_memory_reserved()/2**20)
