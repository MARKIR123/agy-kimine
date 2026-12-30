"""Bake the 24 fps cheer and side-sit keys. Run with numpy and scipy.
Coordinates in native dots, xyz = depth, screen right, up. The bind rotations
of the hanging arms are removed after solving, as in live.js stand().
"""
import base64
import json
import zlib
from pathlib import Path
import numpy as np
from numpy.linalg import norm
from scipy.spatial.transform import Rotation as R
from scipy.optimize import brentq
from scipy.interpolate import CubicHermiteSpline, PchipInterpolator

actor = Path(__file__).resolve().parents[2] / 'src/renderer/actor'
data = json.loads((actor / 'actor.json').read_text(encoding='utf8'))
heads = dict(zip(data['names'], np.array(data['heads']) / data['px']))
bones = 'root hips chest head armL foreL armR foreR thighL shinL thighR shinR'.split()


# Solve against the packed shoe surface. A sideways shoe rolls onto its
# outside edge well before the shin finishes rotating.
raw = zlib.decompress(base64.b64decode(data['blob']))
vertices = np.frombuffer(raw, np.uint8, count=data['nv']*24).reshape(-1,24)
xyz = vertices[:,:6].copy().view('<i2')*(1.2/32767/data['px'])
feet = xyz[(vertices[:,6]%32 == data['G']['leg']) & (xyz[:,2] < -20)]
finger = np.array([7.688,-49.573,33.725]) - [7.45,-44,31]


def rot(x=0, y=0, z=0):
    return R.from_euler('xyz', [x, y, z], degrees=True)


def mix(a, b, k):
    return a * R.from_rotvec((a.inv() * b).as_rotvec() * k)


def ease(i, a, b):
    k = np.clip((i-a)/(b-a), 0, 1)
    return k*k*(3-2*k)


def curve(i, keys):
    return PchipInterpolator(list(keys), list(keys.values()))(np.clip(i, min(keys), max(keys)))


def align(u, v):
    u, v = u/norm(u), v/norm(v)
    return R.from_quat(np.r_[np.cross(u, v), 1+u@v])


def arm(sign, chest, base, target, hint, offset, twist=0):
    side = 'L' if sign == 1 else 'R'
    a, b = heads['arm'+side], heads['fore'+side]
    first, second = b-a, [7.45, sign*44, 31]-b
    shoulder = base + chest.apply(a-heads['chest']+offset)
    p, e = target-shoulder, hint-shoulder
    d = min(norm(p), norm(first)+norm(second)-.01)
    u = p/norm(p)
    length = (d*d+first@first-second@second)/(2*d)
    w = e-u*(u@e)
    elbow = u*length + np.sqrt(first@first-length**2)*w/norm(w)
    a0, b0 = rot(-63*sign, -7), rot(-7*sign)
    upper = align(a0.apply(first), elbow)*a0
    fore = align((upper*b0).apply(second), u*d-elbow)*upper*b0
    if twist:
        fore = R.from_rotvec(np.deg2rad(twist)*fore.apply(second)/norm(second))*fore
    return chest.inv()*upper*a0.inv(), upper.inv()*fore*b0.inv()


def stance(drop, pitch=0):
    # Roll around the loaded toe instead of translating the shoe across the floor.
    if abs(drop)+abs(pitch) < 1e-6:
        return 0, 0, 0
    pivot = np.array([10., 0., -8.83])
    dx, _, dz = pivot-rot(y=pitch).apply(pivot)
    f, down = dx-.485, 30.7-drop
    reach = np.hypot(f, down)
    u, v = 19.408, 11.30
    angle = np.arctan2(-f, down) - np.arccos(np.clip((u*u+reach**2-v*v)/(2*u*reach), -1, 1))
    shin = angle + np.arccos(np.clip((reach**2-u*u-v*v)/(2*u*v), -1, 1))
    return np.degrees(angle)-1.432, np.degrees(shin), dz-drop


def cheer(i, big):
    # Small: source 0..24, shorten the 24..60 hold to 13 frames.
    # Big: skip the repeated neutral lead-in. 20 corresponds to source 52.
    if big:
        drop, flight, tuck, grip, lift = curve(i, {
            0:[0,0,0,0,0], 4:[1,0,0,.2,0], 9:[5.8,0,0,.86,0],
            12:[3,0,0,1,.1], 14:[0,0,0,1,.4], 16:[0,8,.27,1,.7],
            20:[0,16,1,1,1], 23:[0,14,.91,1,1], 26:[0,7,.24,1,.85],
            29:[0,0,0,1,.48], 32:[5.6,0,0,1,.26], 39:[0,0,0,1,.46],
            46:[0,0,0,.99,.43], 53:[1,0,0,.45,0], 62:[0,0,0,0,0]})
        x, y, z, ex, ey, ez = curve(i, {
            0:[11,23,3,10,19,20], 9:[25,10,8,12,24,16],
            13:[27,15,23,13,25,22],16:[24,27,52,14,26,31],
            20:[21,31,69,14,26,50],23:[21,32,67,14,26,50],
            29:[22,29,43,14,25,22],32:[23,27,36,14,25,17],
            39:[24,26,44,14,25,23],45:[24,27,43,14,25,23],
            52:[22,33,16,14,23,17],57:[15,28,6,10,21,18],62:[11,23,3,10,19,20]})
        toe = 0
        # Leave the apex immediately. The first grounded sample already
        # carries weight, so the same parabola ends below neutral.
        if 20 < i < 29:
            t = i-20
            # Soften the knees just before contact without changing the
            # airborne trajectory. The stance solver subtracts drop again.
            drop = {27:.018, 28:.18}.get(i, 0)
            flight = 16-.42*t-(16.98-.42*9)*(t/9)**2 + drop
            tuck = curve(i, {20:1, 22:.87, 24:.56, 26:.20, 28:0})
        if 29 <= i < 32:
            drop = [.98, 2.96, 4.75][i-29]
        if 60 <= i < 63:
            drop = [.34, .105, .003][i-60]
        weight = ease(i,0,9)*(1-ease(i,53,62))
    else:
        drop, toe, grip, lift = curve(i, {
            0:[0,0,0,0], 4:[.1,0,0,0], 13:[7.6,0,1,0], 16:[4.8,0,1,.1],
            19:[0,0,1,.65], 23:[0,24,1,1], 24:[0,24,1,1],
            29:[0,0,1,.8], 36:[0,0,1,.78], 41:[2.3,0,.45,.08],
            48:[0,0,0,0], 51:[0,0,0,0]})
        x, y, z, ex, ey, ez = curve(i, {
            0:[11,23,3,10,19,20],5:[12,24,3,10,19,19],
            13:[19,32,6,12,22,12],16:[26,31,16,12,23,15],
            20:[30,18,40,19,18,24],24:[30,17,43,19,18,25],
            29:[30,18,38,19,18,21],36:[30,18,38.5,19,18,22],
            40:[25,28,21,14,21,15],43:[20,33,10,12,22,15],
            47:[13,26,4,10,20,18],51:[11,23,3,10,19,20]})
        weight = ease(i,4,13)*(1-ease(i,43,51))
        flight = tuck = 0
        # A straight knee is singular for the two-link solve. Take the
        # weight on the toes while the knee is still unfolding.
        if 17 <= i < 23:
            drop, toe = [(3.24,0), (1.73,1), (.76,4.5), (.26,9.8),
                         (.14,16.4), (.025,22)][i-17]
        if 35 <= i < 38:
            drop = [.006, .074, .32][i-35]
    hip, shin, rise = stance(drop, toe)
    rise += flight
    turns = [rot(), rot(), rot(), rot(y=-(3.5 if big else 7)*lift)]
    offsets = {'head':[(.55 if big else 2.25)*lift,0]}
    for k, s in [(1,'L'),(-1,'R')]:
        up, forward = (2.5*lift,lift) if big else (1.5*lift,2*lift)
        pair = arm(k, rot(), heads['chest']+[0,0,rise], [x,k*y,z], [ex,k*ey,ez], [forward,0,up])
        turns.extend(mix(rot(), a, weight) for a in pair)
        offsets['arm'+s] = [up,forward]
    for k in [1,-1]:
        thigh = mix(rot(y=hip),rot(-11*k,-38),tuck)
        calf = mix(rot(y=shin),rot(26*k,84),tuck)
        turns.extend([thigh,thigh.inv()*calf])
    ankle = toe-shin-15*tuck
    return turns, rise, offsets, [ankle,ankle,grip,0,0]


def sit(i):
    # Stay on the left shoe until the right palm takes the weight. Roll the
    # feet onto their sides under the hem, then bring the free hand to the lap.
    # The exit loads the palm first and plants the feet before extending.
    enter = i < 100
    down = ease(i,12,42) if enter else 1-ease(i,129,155)
    lean = ease(i,22,42) if enter else 1-ease(i,128,151)
    settle = ease(i,50,66) if enter else 1-ease(i,108,124)
    breath = ease(i,66,86)*(1-ease(i,86,110))
    push = ease(i,115,123)*(1-ease(i,123,129))
    drop = 17.65*down-.20*settle
    if 42 < i < 50:
        drop += .55*np.sin(np.pi*(i-42)/8)**2
    hips, chest = rot(12*lean), rot(23*lean+.3*settle+1.4*push)
    head = rot(8*lean-5*settle+1.5*push)
    base = heads['hips']+[0,0,-drop]+hips.apply(heads['chest']-heads['hips'])
    turns = [rot(), hips, hips.inv()*chest, chest.inv()*head]
    offsets = {}
    for k, s in [(1,'L'),(-1,'R')]:
        reach = ease(i,14,42) if enter else 1-ease(i,130,155)
        up = 0 if k==1 else -4.95*reach
        offsets['arm'+s] = [up,0]
        if k == -1:
            target = [10,-24,-24.8]
            hint, twist = [8,-21,-10], -54
        else:
            target = [18+7*settle,28-18*settle,-5-settle+3*np.sin(np.pi*settle)]
            hint, twist = [12+5*settle,21-settle,-2+7*settle], 10+23*settle
        pair = arm(k,chest,base,target,hint,[0,0,up],twist)
        if k == -1:
            # Keep the fingertip fixed while the torso rocks over the palm.
            for _ in range(9):
                fore = chest*pair[0]*rot(-63*k,-7)*pair[1]*rot(-7*k)
                target = .5*(target+([12.7,-26.1,-29.6]-fore.apply(finger)))
                pair = arm(k,chest,base,target,hint,[0,0,up],twist)
        turns.extend(mix(rot(), a, reach) for a in pair)
    ankles = []
    for k,s in [(1,'L'),(-1,'R')]:
        fold = (ease(i,42,50) if k==1 else ease(i,34,48)) if enter else (
            1-ease(i,117,128) if k==1 else 1-ease(i,121,133))
        pivot = heads['thigh'+s]
        pos = heads['hips']+[0,0,-drop]+hips.apply(pivot-heads['hips'])
        hip, shin, _ = stance(pivot[2]-pos[2])
        upper = rot(6,-48) if k==1 else rot(10,-52)
        lower = rot(82,8,18) if k==1 else rot(90,0,57)
        thigh = mix(rot(y=hip),upper,fold)
        calf = mix(rot(y=shin),lower,fold)
        ankle = -shin*(1-fold)
        if fold > 0:
            axis = np.array([8.25,8.25*k,-21])
            knee = heads['shin'+s]
            sole = axis + rot(y=ankle).apply(feet[feet[:,1]*k>0]-axis)
            low = calf.apply(sole-knee)[:,2].min()
            leg = thigh.apply(knee-pivot)
            wanted = -29.83+.7*np.sin(np.pi*fold)-pos[2]-low
            if leg[2] < wanted:
                adjust = brentq(lambda y: rot(y=y).apply(leg)[2]-wanted, -60, 0)
                thigh = rot(y=adjust)*thigh
        turns.extend([hips.inv()*thigh,thigh.inv()*calf])
        ankles.append(ankle)
    return turns,-drop,offsets,[*ankles,0,down,breath]


def ease_reach(frames, sides, start, end):
    # When the target passes through full extension, IK can flip the
    # elbow plane in one sample. Join the two solved poses in rotation
    # space, matching the incoming and outgoing angular velocities.
    for side in sides:
        for bone in ('arm', 'fore'):
            k = 2+3*bones.index(bone+side)
            track = frames[:, k:k+3]
            poses = R.from_euler('xyz', track[[start-1, start, end, end+1]], degrees=True)
            origin = poses[1]
            a, b, c, d = (origin.inv()*poses).as_rotvec()
            curve = CubicHermiteSpline([start, end], [b, c], [b-a, d-c])
            rotations = origin*R.from_rotvec(curve(np.arange(start+1, end)))
            track[start+1:end] = rotations.as_euler('xyz', degrees=True)


def write(name, count, moods, events):
    frames, offsets = [], {}
    tracks = {k:[] for k in ('ankleL','ankleR','gripL','seated','breath','side','prone')}
    for i in range(count):
        joints, z, moves, values = sit(i) if name=='sit' else cheer(i,name=='cheer-a')
        row = np.r_[0,z,R.from_quat([r.as_quat() for r in joints]).as_euler('xyz',degrees=True).flatten()]
        if i in (0,count-1):
            row *= 0
            values = np.zeros(5)
        frames.append(row)
        for key,v in moves.items():
            offsets.setdefault(key,[]).append(v)
        for key,value in zip(tracks,[*values,0,0]):
            tracks[key].append(value)
    frames = np.array(frames)
    if name == 'cheer-b':
        ease_reach(frames, 'LR', 6, 11)
        ease_reach(frames, 'LR', 40, 46)
    if name == 'sit':
        ease_reach(frames, 'R', 130, 136)
    tracks['gripR'] = tracks['gripL']
    def pack(a):
        v = np.round(a,4)
        return np.where(abs(v)<1e-6,0,v).tolist()
    clip = dict(version=1,name=name,fps=24,start='stand',end='stand',bones=bones,
                frames=pack(frames),secondary=[],offsets=[[k,pack(v)] for k,v in offsets.items()],
                tracks={k:pack(v) for k,v in tracks.items()},moods=moods,events=events)
    (actor/'clips'/(name+'.json')).write_text(json.dumps(clip,separators=(',',':'))+'\n')


write('cheer-b',52,[[0,'open'],[16,'sit-touch'],[22,'cheer-b'],[39,'sit-touch'],[45,'open']],
      [[13,'dip'],[24,'peak'],[37,'release'],[51,'rest']])
write('cheer-a',64,[[0,'open'],[6,'sit-settled'],[12,'cheer-a'],[51,'sit-touch'],[57,'open']],
      [[9,'dip'],[14,'takeoff'],[20,'peak'],[29,'land'],[32,'absorb'],[63,'rest']])
write('sit',160,[[0,'open'],[29,'sit-touch'],[61,'shut'],[64,'sit-settled'],[114,'sit-touch'],[144,'open']],
      [[12,'sink'],[42,'plant'],[50,'fold'],[66,'settle'],[115,'push'],[128,'feet'],[155,'stand']])
