"""CPU only. From X:/agy-mocap, set PYTHONPATH to app/scripts/motion-trial
and pass the directory containing yawn-a.mp4 and yawn-b.mp4 as argv[1].
"""
import json
from pathlib import Path
import sys

import cv2
import numpy as np
from scipy.interpolate import PchipInterpolator
from scipy.ndimage import gaussian_filter1d
from scipy.optimize import least_squares
from scipy.spatial.transform import Rotation as R, Slerp
from vision import app, bind, heads, names, track

# Hand centre, elbow and two eye corners in the 640x360 reference.
# Re-seed on occlusions. For B's hidden palm use the far edge of the trim.
A = {
    0: (368,263,356,222,298,161,339,161),
    18:(376,260,356,222,298,171,339,171),
    24:(388,249,358,220,298,169,339,169),
    30:(404,199,358,211,298,160,339,160),
    33:(395,181,363,207,298,157,339,157),
    36:(378,163,366,205,298,154,339,154),
    39:(357,157,362,203,298,151,339,151),
    42:(337,160,362,199,298,149,339,149),
    48:(329,166,362,199,298,148,338,148),
    66:(324,172,361,199,298,148,338,148),
    72:(325,171,361,200,298,148,338,148),
    75:(335,164,362,200,298,150,338,150),
    78:(350,162,363,202,298,154,338,154),
    81:(371,164,362,204,298,160,338,160),
    84:(390,179,362,209,298,165,338,165),
    87:(404,201,359,218,298,168,338,168),
    90:(400,233,356,220,298,168,338,168),
    93:(383,257,356,220,298,164,338,164),
    108:(368,263,356,222,298,160,338,160),
    114:(368,263,356,222,298,161,339,161),
}
B = {
    0:A[0],12:(366,252,354,218,301,168,342,169),
    18:(347,241,359,219,305,169,346,172),
    21:(343,226,364,215,308,169,348,173),
    24:(335,215,365,215,310,168,350,173),
    27:(332,198,365,211,310,165,350,169),
    30:(331,190,364,208,310,163,350,166),
    36:(328,183,362,207,309,161,349,162),
    48:(328,187,362,209,308,166,348,167),
    53:(331,193,362,209,308,166,348,167),
    72:(338,191,363,211,299,162,338,161),
    75:(339,171,364,204,299,162,338,162),
    78:(340,164,365,204,299,161,338,162),
    84:(332,170,365,201,300,161,338,162),
    90:(339,166,364,201,300,161,338,162),
    93:(343,166,364,201,300,161,338,162),
    96:(348,167,364,201,300,166,338,166),
    99:(357,194,363,207,300,167,338,167),
    102:(365,232,359,213,299,163,339,163),
    105:(368,251,357,220,299,161,339,161),
    108:A[0],
}


def observations(video, marks):
    cap = cv2.VideoCapture(str(video))
    assert cap.get(5) == 24 and cap.get(7) == 120
    gray = [cv2.cvtColor(cap.read()[1], cv2.COLOR_BGR2GRAY) for _ in range(120)]
    cap.release()
    obs = np.zeros((120,4,2))
    for a,b in zip(marks,list(marks)[1:]):
        if a == 53:  # No flow or smoothing across the discarded reset.
            continue
        first,last = [np.reshape(marks[j],(4,2)) for j in [a,b]]
        f,ok = track(gray,a,b,first)
        r,valid = track(gray,b,a,last)
        u = np.linspace(0,1,b-a+1)[:,None,None]
        line = first*(1-u)+last*u
        obs[a:b+1] = (1-u)*np.where(ok[...,None],f,line)+u*np.where(valid[::-1,:,None],r[::-1],line)
    return obs


def ease(t):
    t = np.clip(t,0,1)
    return t*t*(3-2*t)


def rot(v):
    return R.from_euler('xyz',v,degrees=True)


# Native-dot calibration. Elbow bends across the picture plane. Extension in
# depth is carried by the upper arm so the viewer sees the side of the cuff.
# frame, upper swing, upper yaw, lower swing, forward reach, shoulder rise
arc_a = [
    (18,-63,0,-70,0,0),(24,-54,-23,-53,1,0),(30,-23,-42,8,2,0),
    (36,-9,-50,81,7,0),(39,-8,-56,102,8,0),(43,-9,-65,124,7,0),
    (48,-11,-69,131,8,0),(66,-12,-69,135,8,0),(72,-12,-69,134,8,0),
    (78,-9,-59,109,6,0),(81,-9,-52,85,7,0),(84,-17,-47,46,3,0),
    (87,-35,-42,6,2,0),(90,-53,-25,-43,1,0),(94,-63,0,-70,0,0)]
arc_b = [
    (10,-63,0,-70,0,0),(16,-52,-42,-94,7,0),(21,-31,-55,-160,9,0),
    (25,-22,-66,-189,8,0),(30,-14,-68,-210,9,0),(36,-12,-69,-220,9,0),
    (53,-13,-69,-218,9,0),(72,-12,-69,-219,9,0),(77,6,-63,-235,9,1),
    (93,6,-63,-235,9,1),(96,3,-61,-231,9,0),(99,-23,-57,-184,8,0),
    (102,-39,-49,-145,7,0),(105,-51,-39,-100,7,0),(108,-63,0,-70,0,0)]


def fit(variant, marks, arc):
    rub = variant == 'b'
    # 53 -> 72 is a single cut at the same pose, then five frames to eye.
    src = np.r_[0:54,72:109] if rub else np.arange(115)
    n = len(src)
    name = 'yawn-'+variant
    obs = observations(Path(sys.argv[1])/(name+'.mp4'), marks)[src]
    obs = gaussian_filter1d(obs,.85,axis=0)
    def window(a,b,c,d):
        return ease((src-a)/(b-a))*ease((d-src)/(d-c))
    weight = window(10,19,103,108) if rub else window(18,29,89,94)
    near = window(23,33,96,102) if rub else window(36,43,74,81)
    eye = window(72,77,96,99) if rub else np.zeros(n)
    inhale = window(14,34,46,75) if rub else window(24,48,72,87)
    shift = window(2,18,96,108) if rub else window(6,18,91,103)
    rest = np.zeros(n)
    frames = np.zeros((n,12,3))
    gaze = obs[:,2:].mean(axis=1)
    drift = (gaze-gaze[0])*.46
    if rub:
        # The cut skips 18 source frames. Ease out the breath in output
        # time and start lifting the wrist on the first frame after the cut.
        inhale[52:61] = inhale[52]*(1-ease(np.arange(9)/8))
        eye[53:60] = ease(np.arange(7)/6)
        # Keep the coupled root, head yaw and resting arm on the same curve.
        drift[52:59] = drift[52]+ease(np.arange(7)/6)[:,None]*(drift[58]-drift[52])
    lean = np.clip(drift[:,0]*.24,-1,1.25)*shift
    frames[:,0,0] = -lean
    frames[:,1,0] = lean
    frames[:,2,0] = -lean*.6
    frames[:,3,0] = np.clip((obs[:,2,1]-obs[:,3,1])*.74,-3,3)*shift
    if rub:
        frames[52:57,3,0] = frames[52,3,0]+ease(np.arange(5)/4)*(frames[56,3,0]-frames[52,3,0])
    frames[:,3,1] = np.clip(drift[:,1]*.85,-4.5,4)*shift-1.7*inhale
    frames[:,3,2] = np.clip(drift[:,0]*.85,-2,4)*shift
    frames[:,6,0] = -np.clip(.7*drift[:,0]+1.7*inhale,-2,6)*shift
    # The root leans around the floor. Counter its rotation in the legs.
    frames[:,8,0] = frames[:,10,0] = -lean
    chest = .78*inhale
    shoulder = np.zeros((n,2))
    upper_bind = R.from_matrix(bind[4])
    lower_bind = R.from_matrix(bind[5])
    trajectory = np.array(arc)
    guide = PchipInterpolator(trajectory[:,0],trajectory[:,1:],axis=0)(
        np.clip(src,arc[0][0],arc[-1][0]))
    grip = ease(2*weight)
    for i in np.flatnonzero(weight):
        a,b,c,x,z = guide[i]
        w = weight[i]
        # Calibrate from the two eye corners rather than following the
        # distorted length of the generated sleeve. Keep a depth clearance.
        palm,elbow = (obs[i,:2]-gaze[i])*[.47,-.47]
        u = eye[i]
        if rub:
            y = 3.65+u*(np.clip(palm[0]+1,8.1,12.6)-3.65)
            up = 42.5+u*(52.3+np.clip(palm[1],-3,1)-42.5)
        else:
            y = 5.35+np.clip((palm[0]-5)*.17,-.7,1.25)
            up = 43.4+np.clip((palm[1]+9)*.20,-.8,.9)
        centre = np.array([32.,y,up])
        def chain(q):
            ra,rb,rc,depth,fwd,rise = q
            upper = rot([ra,-7*(1-w),rb])
            lower = rot([rc,0,0])*rot([0,-7*(1-w),-depth])
            joint = heads[4]+[fwd,0,rise]+upper.apply(heads[5]-heads[4])
            tip = joint+lower.apply([.175,17.81,.443])
            return upper,lower,joint,tip
        q0 = np.array([a,b,c,w*10,x,z])
        target = chain(q0)[3]
        target[1:] += np.clip(palm+[0,54]-target[1:],-5,5)*.4
        target = (1-near[i])*target+near[i]*centre
        if rub:
            # Clear the flared hem before crossing the front of the body.
            target[0] = max(target[0], 26*window(11,18,104,108)[i])
        joint_goal = [24,elbow[0],54+elbow[1]]
        def cost(q):
            _,_,joint,tip = chain(q)
            return np.r_[1.9*(tip-target),.25*(joint-joint_goal),
                         (q-q0)*[.13,.11,.09,.2,.55,.85]]
        sol = least_squares(cost,q0,bounds=([-100,-110,-270,-12,0,-2],[35,0,166,16,13,3]),
                            max_nfev=20).x
        upper,lower,_,tip = chain(sol)
        shoulder[i] = sol[[5,4]]*w
        # Ease back into the exact bind pose without a wrist flip.
        upper = Slerp([0,1],R.concatenate([upper_bind,upper]))(w)
        lower = Slerp([0,1],R.concatenate([upper_bind*lower_bind,lower]))(w)
        frames[i,4] = (upper*upper_bind.inv()).as_euler('xyz',degrees=True)
        frames[i,5] = (upper.inv()*lower*lower_bind.inv()).as_euler('xyz',degrees=True)
        if src[i] in (36,48,66,78,84,93):
            print(name,src[i],tip.round(2),sol.round(1))
    if rub:
        moods = [(0,'open'),(8,'sleepy'),(12,'shut'),(24,'yawn'),(72,'shut'),
                 (75,'open'),(96,'shut'),(102,'sleepy'),(107,'open')]
        events = [(12,'resist'),(24,'inhale'),(48,'release'),(72,'raise'),(78,'rub'),(93,'drop'),(108,'rest')]
    else:
        moods = [(0,'open'),(12,'sleepy'),(18,'shut'),(24,'yawn'),(88,'shut'),
                 (93,'sleepy'),(105,'shy'),(112,'open')]
        events = [(24,'inhale'),(42,'cover'),(48,'peak'),(72,'exhale'),(105,'peek'),(114,'rest')]
    def timing(keys):
        return [[int(np.searchsorted(src,i)),value] for i,value in keys]
    clip = dict(version=1,name=name,fps=24,start='stand',end='stand',bones=names,
                frames=np.c_[rest,rest,frames.reshape(n,-1)],secondary=[],
                offsets=[['chest',np.c_[chest,rest]],['armL',shoulder]],
                tracks=dict(side=rest,prone=rest,seated=rest,breath=rest,gripL=grip),
                moods=timing(moods),events=timing(events))
    target = app/'src/renderer/actor/clips'/(name+'.json')
    target.write_text(json.dumps(clip,default=lambda a:np.round(a,3).tolist(),
                                 separators=(',',':'),allow_nan=False)+'\n')


def verify_face(variant,raw,rows):
    # Read the unlit native palette, before resizing or compositing the sheet.
    # Coordinates are in the 128x144 actor view, not the reference movie.
    def count(im,colors):
        return sum((im == list(bytes.fromhex(c))).all(axis=2).sum() for c in colors)

    actor = json.loads((app/'src/renderer/actor/actor.json').read_text(encoding='utf8'))
    top = actor['top']/actor['px'] + 11
    if variant=='b':
        # Compare actual rendered native dots across the cut, before resizing.
        frames = raw.reshape(-1,144,10,128,4).transpose(0,2,1,3,4).reshape(-1,144,128,4)
        steps = np.any(frames[53:56]!=frames[52:55],axis=3).sum(axis=(1,2))
        assert steps[1] <= max(steps[0],steps[2])*1.15, ('cut pixel spike',steps)
        top_rows = [np.flatnonzero(im[:,:,3].any(axis=1))[0] for im in frames[53:55]]
        assert top_rows[0]==top_rows[1], ('head step',top_rows)
        heights = [r['palm'][2] for r in rows[53:61]]
        assert np.all(np.diff(heights)>0), ('wrist reversal',heights)
        print('cut changed pixels',steps,'top',top_rows,'palm',np.round(heights,3))
    ranges = [(42,72)] if variant=='a' else [(30,53),(57,77)]
    for first,last in ranges:
        for i in range(first,last+1):
            y0,x0 = i//10*144,i%10*128
            im = raw[y0:y0+144,x0:x0+128,2::-1]
            mouth = count(im[61:73,58:72],['d06679','f292a6'])
            if variant=='a':
                assert mouth>=20, (variant,i,'lost open mouth')
            elif i<=53:
                assert mouth==0, (variant,i,'mouth peeking out')
            else:
                assert count(im[53:65,68:80],['98561c','e89e2c','ffda60','f6d87a'])==0, (variant,i,'iris')
            _,side,up = rows[i]['palm']
            x,y = int(64+side),int(112-up)
            assert not count(im[y-3:y+3,x-3:x+3],['f6d87a','c69e4c']), (variant,i,'gold on fist')
            assert not count(im[y-3:y+1,x-2:x+2],['1b142e']), (variant,i,'ink over skin')
            # Measure the contour relative to the projected wrist. The three
            # underside dots must sit on either cheek shadow or cuff lining.
            rub = variant=='b' and i>=57
            x = round(64+side)-4
            y = round(top-up-(3 if rub else 3.5))
            line = (im[y:y+7,x:x+8] == [0x9a,0x6f,0x81]).all(axis=2)
            if rub:
                assert line[0,1:6].tolist()==[1,1,0,1,1], (variant,i,'knuckles')
                assert line[1:3,3].all() and not line[3,3], (variant,i,'vertical split')
            else:
                assert line[[2,4],:3].all() and not line[[2,4],3].any(), (variant,i,'fingers')
                assert not line[3,1:6].any(), (variant,i,'floating crease')
            assert count(im[y+3:y+5,x+5:x+7],['f7d2cc'])>=2, (variant,i,'wrist shading')
            base = 5 if rub else 6
            assert line[base,1:4].all(), (variant,i,'underside')
            cuff = ['1b142e','3a346c']
            edge = x+(8 if rub else 7)
            assert count(im[y+2:y+4,edge:edge+1],cuff)==2, (variant,i,'cuff gap')
            assert count(im[y+base+1:y+base+2,x+1:x+4],cuff+['f7d2cc'])==3, (variant,i,'shadow')
        print(variant,first,last,'native contact pixels ok')


def sheet(variant, phases):
    from vision import out
    name = 'yawn-'+variant
    raw = cv2.imread(str(out/(name+'-frames.png')),cv2.IMREAD_UNCHANGED)
    rows = json.loads((out/(name+'-frames.json')).read_text())
    verify_face(variant,raw,rows)
    v = cv2.VideoCapture(str(Path(sys.argv[1])/(name+'.mp4')))
    film = [v.read()[1] for _ in range(120)]
    v.release()
    board = np.full((500*((len(phases)+2)//3),3*908,3),(246,249,251),np.uint8)
    for j,f in enumerate(phases):
        cell = board[500*(j//3):500*(j//3+1),908*(j%3):908*(j%3+1)]
        idx = f if variant=='a' or f<=53 else f-18
        actor = raw[144*(idx//10):144*(idx//10+1),128*(idx%10):128*(idx%10+1)]
        img = np.where(actor[:,:,3:]>0,actor[:,:,:3],(246,249,251)).astype(np.uint8)
        cv2.putText(cell,'%s   f%03d     video    |   3D     |    1x    |    6x'%(name,f),
                    (8,23),0,.53,(72,47,60),1,cv2.LINE_AA)
        cell[92:394,:214] = film[f][38:340,213:427]
        cell[94:382,215:415] = cv2.resize(img[:,14:114],(200,288),interpolation=0)
        cell[158:302,405:533] = img
        # Follow the hand on the way up so the 6x view includes the cuff.
        pose = rows[idx]['palm']
        x = max(36, int(64+pose[1])-53)
        y = max(23, int(112-pose[2])-65)
        cell[36:492,530:902] = cv2.resize(img[y:y+76,x:x+62],(372,456),interpolation=0)
        cell[-2:,:] = (215,214,219)
        cell[:,-2:] = (215,214,219)
    cv2.imwrite(str(out/(name+'-fit.png')),board)
    return board


def hands():
    # Keep the two e491909 yawn-*-frames.png strips as yawn-*-e491909.png.
    from vision import out
    def actor(name,i):
        raw = cv2.imread(str(out/('yawn-'+name+'.png')),cv2.IMREAD_UNCHANGED)
        im = raw[144*(i//10):144*(i//10+1),128*(i%10):128*(i%10+1)]
        return np.where(im[:,:,3:]>0,im[:,:,:3],(246,249,251)).astype(np.uint8)

    def caption(panel,x,y,label):
        cv2.putText(panel,label,(x,y),0,.6,(72,47,60),1,cv2.LINE_AA)

    def crop(img):
        return cv2.resize(img[43:85,38:92],(432,336),interpolation=0)

    result = np.full((381*8+390,1570,3),(246,249,251),np.uint8)
    for group,(variant,indices) in enumerate([('a',[42,60,72,108]),('b',[30,42,78,90])]):
        v = cv2.VideoCapture(str(Path(sys.argv[1])/('yawn-'+variant+'.mp4')))
        film = [v.read()[1] for _ in range(120)]
        v.release()
        for k,f in enumerate(indices):
            y = 381*(group*4+k)
            cell = result[y:y+381]
            i = f if variant=='a' or f<=53 else f-18
            before,after = [actor(variant+'-'+suffix,i) for suffix in ['e491909','frames']]
            for x,title in [(10,'yawn-%s  f%03d  video'%(variant,f)),(433,'e491909   /   8x'),
                            (884,'revised   /   8x'),(1340,'1x   before   /   after')]:
                caption(cell,x,25,title)
            cell[36:372,8:411] = cv2.resize(film[f][115:215,260:380],(403,336))
            cell[36:372,427:859] = crop(before)
            cell[36:372,876:1308] = crop(after)
            for x,img in [(1320,before),(1444,after)]:
                cell[121:265,x:x+120] = img[:,4:124]
            cell[-2:] = (215,214,219)
    for x,title,img in [(12,'standing',actor('a-frames',0)),(533,'thinking',actor('think-frames',25)),
                        (1054,'yawn-a',actor('a-frames',60))]:
        caption(result,x,len(result)-358,title+'   /   8x')
        result[-343:-7,x:x+432] = crop(img)
    cv2.imwrite(str(out/'yawn-hands2.png'),result)
    if '--parts' in sys.argv:
        for i in range(5):
            cv2.imwrite(str(out/('yawn-details%d.png'%i)),result[i*762:(i+1)*762])


if '--sheet' in sys.argv:
    if '--hands' in sys.argv:
        hands()
    from vision import out
    a = sheet('a',[0,12,18,24,30,36,39,42,48,60,66,72,78,81,87,92,108,114])
    b = sheet('b',[0,12,18,21,24,30,42,48,53,72,75,78,84,90,93,99,102,108])
    cv2.imwrite(str(out/'yawn-fit.png'),np.vstack([a,b]))
else:
    fit('a',A,arc_a)
    fit('b',B,arc_b)
