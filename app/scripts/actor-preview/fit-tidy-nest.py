"""Bake the approved tidy-nest-b poses, in native dots (depth, right, up).
Run with numpy/scipy. The source numbering starts at 7, the clip at 0.
"""
import json
import numpy as np
from scipy.interpolate import PchipInterpolator
from scipy.optimize import brentq
from pathlib import Path
from scipy.spatial.transform import Rotation as R
from numpy.linalg import norm

out = Path(__file__).resolve().parents[2] / "src/renderer/actor"
data = json.loads((out / "actor.json").read_text())

px = data["px"]
P = dict(zip(data["names"], np.array(data["heads"]) / px))


def rot(x=0, y=0, z=0):
    return R.from_euler("xyz", [x, y, z], degrees=True)


def align(u, v):
    u, v = u / norm(u), v / norm(v)
    return R.from_quat(np.r_[np.cross(u, v), 1 + u @ v])


def joint(u, v, d, hint):
    l = min(norm(d), norm(u) + norm(v) - 0.001)
    vv = d / norm(d)
    x = (l * l + u @ u - v @ v) / (2 * l)
    tan = hint - vv * (hint @ vv)
    e = x * vv + np.sqrt(u @ u - x * x) * tan / norm(tan)
    return e, vv * l - e


def solve(f, drop, hip, body, head, targets, back):
    h = rot(*hip)
    b = rot(*body)
    q = rot(*head)
    origin = P["hips"] + [-back, 0, -drop]
    base = origin + h.apply(P["chest"] - P["hips"])
    turn = [["root", 0, 0]]

    def add(n, r):
        turn.extend([[n, i, v] for i, v in enumerate(r.as_euler("xyz", degrees=True))])

    add("hips", h)
    add("chest", h.inv() * b)
    add("head", b.inv() * q)

    ankle = []
    for sign, s in [(1, "L"), (-1, "R")]:
        thigh = P["thigh" + s]
        knee = P["shin" + s]
        foot = np.array([8.25, sign * 8.25, -21.0])
        j = origin + h.apply(thigh - P["hips"])
        u, v = knee - thigh, foot - knee

        def residual(angle):
            return norm(foot - j - rot(y=angle).apply(v)) - norm(u)

        angle = brentq(residual, 0, 165) if residual(0) < 0 else 0
        l = rot(y=angle)
        m = align(u, foot - j - l.apply(v))
        add("thigh" + s, h.inv() * m)
        add("shin" + s, m.inv() * l)
        ankle.append(-l.as_euler("xyz", degrees=True)[1])
        a = P["arm" + s]
        fore = P["fore" + s]

        shoulder = base + b.apply(a - P["chest"])
        target = targets[0 if sign == 1 else 1]
        if not target:
            continue
        x, y, z, ex, ey, ez = target[:6]
        if f in (44, 45, 58, 59, 60, 61, 62, 66) and sign == 1:
            # Radial rim centreline from Collision.support; a compact fist is four dots to the underside.
            lateral = np.array([x, y + 79])
            radial = norm(lateral) * (1 - 1 / np.hypot(x / 46, (y + 79) / 51))
            z = (
                data["top"] / px
                + 11
                - 141
                + 65
                - 46
                + np.sqrt(11 ** 2 - radial ** 2)
                - (0.85 if f in (45, 59) else 0.4 if f == 60 else 0)
            )
        angle = target[6] if len(target) > 6 else 0
        upper = fore - a
        lower = np.array([7.45, 44 * sign, 31]) - fore
        first, second = joint(upper, lower, [x, y, z] - shoulder, [ex, ey, ez] - shoulder)
        ba = rot(-63 * sign, -7)
        bf = rot(-7 * sign)
        up = align(ba.apply(upper), first) * ba
        low = align((up * bf).apply(lower), second) * up * bf
        if angle:
            low = R.from_rotvec(np.deg2rad(angle) * second / norm(second)) * low
        add("arm" + s, b.inv() * up * ba.inv())
        add("fore" + s, up.inv() * low * bf.inv())
    if 28 <= f <= 70:
        for n in ("skirtL", "skirtF", "skirtR", "skirtB"):
            add(n, h.inv() * rot(1, 8, hip[2]))
        turn.extend([["hairR1", 1, 40], ["hairR1", 0, 17], ["hairR2", 1, 12], ["hairL1", 1, -10]])
    for part in ["L", "R"]:
        turn.extend(
            [
                ["hair" + part + "1", 0, drop * (2.3 if part == "R" else 0.35)],
                ["hair" + part + "2", 0, drop * (0.75 if part == "R" else -0.4)],
            ]
        )
    if f in (33, 44, 62, 78):
        previous = h
        if f == 78:
            dirs = [
                [-1, 0.7, -0.5],
                [-0.5, 1, -0.2],
                [-0.1, 1, -0.1],
                [0, 1, 0],
                [0, 1, 0.16],
                [0, 1, 0.55],
                [0, 1, 1.6],
            ]
        if f == 33:
            dirs = [
                [-0.5, 1, 0.05],
                [0, 1, 0.1],
                [0, 1, 0.1],
                [0, 1, 0.15],
                [0, 1, 0.2],
                [0, 1, -0.25],
                [0, 1, -0.85],
            ]
        if f in (44, 62):
            dirs = [[-0.6, 1, -0.2], [-0.6, 1, -0.05], [0, 1, 0.1], [0, 1, 0.25]]
            dirs += (
                [[0, 1, 2.5], [0, 1, 1.5], [0, 1, 0.15]]
                if f == 44
                else [[0, 1, 1], [0, 0.45, 1], [0, -0.15, 1]]
            )
        for i, direction in enumerate(dirs, 1):
            baseVector = P["tail" + str(i + 1)] - P["tail" + str(i)] if i < 7 else [-2, 6, 5]
            world = align(baseVector, np.array(direction))
            add("tail" + str(i), previous.inv() * world)
            previous = world
    # Collapse successive turns about one axis in the original hand poses.
    turns = {}
    for name, axis, d, *_ in turn:
        turns.setdefault(name, [0.0, 0.0, 0.0])[axis] += d
    return turns, ankle


# Hip sink, backward shift, absolute hips/chest/head xyz, then two hand
# targets (palm xyz, elbow pole xyz, optional wrist roll). Hold the rim
# on the downbeat, then let the hand travel along it before it comes up.
neutral = [0, 0, [0] * 3, [0] * 3, [0] * 3, None, None]
keys = {
    7: neutral,
    16: [
        1,
        0,
        [0, 0, -4],
        [4, 6, -30],
        [0, 8, -27],
        [21, 21, 3, 20, 16, 18],
        [12, -24, 2, 5, -18, 16, -10],
    ],
    24: [
        2,
        1,
        [3, 9, -24],
        [10, 21, -45],
        [-1, 8, -30],
        [31, 2, 8, 32, 12, 17, 20],
        [6, -39, 12, 2, -25, 10],
    ],
    33: [
        5,
        2,
        [7, 21, -46],
        [21, 40, -55],
        [-3, 8, -29],
        [22, -32, 7, 19, -18, 9, 30],
        [1, -47, 13, 0, -27, 10],
    ],
    39: [
        6,
        2.5,
        [8, 23, -48],
        [22, 45, -55],
        [-2, 8, -30],
        [23, -31, 8, 19, -18, 11, 20],
        [1, -46, 11, -4, -28, 9],
    ],
    44: [
        8,
        3,
        [8, 24, -49],
        [22, 54, -55],
        [-2, 9, -30],
        [23, -31, 0, 18.95, -18, 10, 7],
        [0, -46, 6, -5, -28, 7],
    ],
    52: [
        6,
        2.5,
        [7, 22, -50],
        [21, 44, -55],
        [-2, 7, -29],
        [24, -31, 8, 20, -18, 10, 20],
        [2, -46, 12, -4, -28, 9],
    ],
    58: [
        8,
        2,
        [7, 23, -51],
        [22, 53, -55],
        [-2, 9, -29],
        [23, -30, 0, 19, -18, 9, 14],
        [1, -46, 7, -4, -28, 7],
    ],
    62: [
        8,
        2,
        [6, 22, -51],
        [23, 51, -55],
        [-2, 8, -29],
        [22, -34, 0, 17, -18, 10, 36],
        [2, -46, 8, -3, -28, 6],
    ],
    66: [
        8,
        2,
        [6, 22, -51],
        [23, 51, -55],
        [-2, 8, -30],
        [20, -34, 0, 18, -18, 10, 32],
        [2, -47, 8, -3, -28, 6],
    ],
    69: [
        7,
        2,
        [6, 20, -48],
        [21, 46, -54],
        [-2, 8, -30],
        [24, -31, 5, 20, -18, 9, 29],
        [2, -46, 11, -3, -28, 8],
    ],
    73: [
        6,
        1.5,
        [5, 15, -34],
        [14, 33, -47],
        [-1, 8, -26],
        [30, -6, 7, 32, 8, 15, 23],
        [3, -41, 9, 0, -24, 11],
    ],
    78: [
        4,
        1,
        [4, 8, -18],
        [3, 21, -39],
        [0, 7, -20],
        [20, 25.4, 4, 27.4, 18, 13, 35],
        [4, -33, 7, 2, -20, 13],
    ],
    92: [0, 0, [0] * 3, [0] * 3, [0, -3, -4], [21.5, 16, 9, 17, 23, 17], None],
    98: [0, 0, [0] * 3, [0] * 3, [0, -2, -3], [21, 17, 8, 17, 23, 17], None],
    114: neutral,
}
keys[45] = keys[44]
keys[59] = keys[58]
# Start rolling as the second pat releases, then ease into the smoothing pose.
for f, k in [(60, 0.46), (61, 0.86)]:
    keys[f] = [(np.array(a) * (1 - k) + np.array(b) * k).tolist() for a, b in zip(keys[58], keys[62])]
keys = dict(sorted(keys.items()))
frames = np.arange(7, 115)


# Hold the preparation one extra frame, then play the final three
# source intervals in two, preserving both contact timestamps.
time = frames.astype(float)
for lift, strike in [(39, 44), (52, 58)]:
    time[lift - 7 : strike - 7] = [*np.linspace(lift, strike - 3, strike - lift - 1), strike - 1.5]


def curve(k):
    x, y = zip(*sorted(k.items()))
    return PchipInterpolator(x, y)(np.clip(time, x[0], x[-1]))


# Keep the reach in front of the skirt as the wrist passes the waist.
controls = {f: (keys[f][5] + [0])[:7] for f in keys if 16 <= f <= 92}
controls[28] = [31, -15, 10, 29, 0, 17, 24]
wrist = curve(controls)
torso = [curve({f: v[j] for f, v in keys.items()}) for j in range(5)]
for f in range(25, 33):
    keys[f] = [v[f - 7].tolist() for v in torso] + [wrist[f - 7].tolist(), None]
keys = dict(sorted(keys.items()))
knots = {}
for f, (drop, back, hip, chest, head, left, right) in keys.items():
    knots[f] = solve(f, drop, hip, chest, head, [left, right], back)[0]
bones = "root hips chest head armL foreL armR foreR thighL shinL thighR shinR".split()
# Start the turn at the base and let each segment peak a frame later.
# Integrate a triangular speed profile inside each approved interval so
# that every joint arrives exactly on its key, at rest.
def tail_curve(times, values, segment):
    result = np.zeros((len(frames), 3))
    for start, end, a, b in zip(times, times[1:], values, values[1:]):
        u = np.arange(end - start) / (end - start)
        peak = ((end - start) // 2 + 0.5 + segment - 4) / (end - start)
        t = np.where(u < peak, u * u / peak, 1 - (1 - u) ** 2 / (1 - peak))
        result[start - 7 : end - 7] = a + (b - a) * t[:, None]
    result[-1] = values[-1]
    if segment == 7:
        # Five frames of residual tip motion after the standing smile.
        result[86:91, 0] += [-1.5, -3, -1.75, -0.25, 0.5]
    return result


samples = {}
for name in dict.fromkeys(n for k in knots.values() for n in k):
    times = [f for f in keys if name not in ("armR", "foreR") or f in (7, 92, 98, 114) or keys[f][6]]
    if name.startswith("tail"):
        times = [7, 16, 33, 44, 62, 78, 92, 114]
    if name.startswith(("hair", "skirt")):
        times = [7, 16, 33, 44, 62, 69, 78, 92, 114]
    # Unwrap the elbow and tail before deriving slopes.
    values = np.unwrap([knots[f].get(name, [0] * 3) for f in times], period=360, axis=0)
    if name.startswith("tail"):
        samples[name] = tail_curve(times, values, int(name[-1]))
    else:
        samples[name] = curve(dict(zip(times, values)))
# Keep the approved positions and the torso timing. Steer the elbow in
# world space through the return arc instead of crossing the shoulder-
# palm axis with a linearly interpolated pole. The last column unwinds
# the wrist independently of the elbow.
release = {
    67: [21.38, -32.60, 1.19, 19.70, -17.00, 9.70, 30.3],
    68: [23.71, -29.41, 2.10, 21.70, -13.30, 9.40, 27.8],
    69: [26.20, -24.91, 3.15, 23.80, -8.70, 10.20, 24.3],
    70: [28.41, -19.39, 3.97, 25.60, -3.80, 12.10, 20.7],
    71: [30.00, -12.91, 4.46, 26.80, 1.10, 15.00, 18.9],
    72: [30.65, -6.02, 4.59, 27.20, 5.20, 18.00, 19.8],
    73: [30.29, 0.93, 4.26, 26.90, 8.20, 20.10, 23.0],
    74: [28.97, 7.72, 3.64, 26.20, 10.40, 21.00, 27.1],
    75: [26.82, 14.14, 3.04, 25.20, 12.10, 20.70, 30.8],
    76: [24.17, 19.57, 2.91, 23.90, 13.20, 19.50, 33.5],
    77: [21.67, 23.40, 3.35, 22.30, 13.60, 18.20, 35.0],
}
drop, back = curve({f: v[:2] for f, v in keys.items()}).T
for f, target in release.items():
    i = f - 7
    hip = samples["hips"][i]
    chest = (rot(*hip) * rot(*samples["chest"][i])).as_euler("xyz", degrees=True)
    pose, _ = solve(f, drop[i], hip, chest, [0] * 3, [target, None], back[i])
    for bone in ("armL", "foreL"):
        samples[bone][i] = pose[bone]

# During smoothing roll around the forearm without moving the point of
# contact. On the return, let both links follow through past frame 78.
track = samples["foreL"]
axis = rot(-7).apply([7.45, 44, 31] - P["foreL"])
for f, angle in [(63, 5.7), (64, 7.7), (65, 5)]:
    track[f - 7] = (rot(*track[f - 7]) * R.from_rotvec(np.deg2rad(angle) * axis / norm(axis))).as_euler(
        "xyz", degrees=True
    )

for bone in ("armL", "foreL"):
    track = samples[bone]
    i = 78 - 7
    step = (rot(*track[i - 1]).inv() * rot(*track[i])).as_rotvec()
    for j, w in enumerate([0.65, 1.13, 1.32, 1.20, 0.94, 0.61, 0.31, 0.10], 1):
        track[i + j] = (rot(*track[i + j]) * R.from_rotvec(step * w)).as_euler("xyz", degrees=True)

rows = []
ankles = []
for i, f in enumerate(frames):
    # Re-solve the legs at each source frame to keep both soles planted.
    legs, shoe = solve(0, drop[i], samples["hips"][i], [0] * 3, [0] * 3, [None, None], back[i])
    ankles.append(shoe)
    row = [0, -drop[i]]
    for n in bones:
        row.extend(legs[n] if n.startswith(("shin", "thigh")) else samples[n][i])
    rows.append(row)


def numbers(a):
    return [round(float(x), 5) if abs(x) > 1e-6 else 0 for x in a]


zero = [0] * len(rows)
left, right = np.array(ankles).T


def grip(hold, end):
    return numbers(curve({7: 0, 16: 0, 29: 1, hold: 1, end: 0, 114: 0}))


secondary = [
    [n, j, numbers(v)] for n, a in samples.items() if n not in bones for j, v in enumerate(a.T) if np.any(v)
]
clip = dict(
    version=1,
    name="tidy-nest",
    fps=24,
    start="stand",
    end="stand",
    bones=bones,
    frames=list(map(numbers, rows)),
    secondary=secondary,
    offsets=[["root", [[0, x] for x in numbers(-back)]]],
    tracks=dict(
        side=zero,
        prone=zero,
        seated=zero,
        breath=zero,
        gripL=grip(98, 110),
        gripR=grip(78, 91),
        ankleL=numbers(left),
        ankleR=numbers(right),
    ),
    moods=[[0, "open"], [6, "tidy-focus"], [80, "cheer-b"], [98, "open"]],
    events=[[37, "pat"], [51, "pat"], [55, "smooth"], [71, "rise"], [85, "smile"]],
)
(out / "clips/tidy-nest.json").write_text(json.dumps(clip, separators=(",", ":")) + "\n")
