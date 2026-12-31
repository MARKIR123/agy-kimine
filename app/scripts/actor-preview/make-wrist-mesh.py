"""Blender --background --factory-startup --python make-wrist-mesh.py

Local dots: +X out of the palm, +Y wrist to knuckles, +Z thumb.
Export a single side. The rigid wrist transform mirrors it at draw time.
"""
import json
import math
from pathlib import Path

import bpy
from mathutils import Euler, Vector


def rounded(t, exponent):
    return math.copysign(abs(t)**exponent, t)


def sculpt(shape):
    vertices, faces, layers = [], [], []

    def volume(center, size, rings, sides, layer=0, rotation=(0, 0, 0), power=.78):
        basis = Euler([math.radians(n) for n in rotation]).to_matrix()
        start = len(vertices)
        for i in range(rings+1):
            latitude = math.pi*(i/rings-.5)
            r = rounded(math.cos(latitude), power)
            for j in range(1 if i in (0, rings) else sides):
                a = math.tau*j/sides
                x = size[0]*r*rounded(math.cos(a), power)
                y = size[1]*rounded(math.sin(latitude), power)
                z = size[2]*r*rounded(math.sin(a), power)
                if layer == 1 and y > 2:
                    # Scallop the upper ridge into three soft knuckles.
                    y -= .38*math.exp(-((abs(z)-1.3)/.58)**2)
                vertices.append(Vector(center)+basis@Vector((x, y, z)))

        def vertex(i, j):
            if i == 0:
                return start
            if i == rings:
                return len(vertices)-1
            return start+1+(i-1)*sides+j % sides

        for i in range(rings):
            for j in range(sides):
                a, b = vertex(i, j), vertex(i, j+1)
                c, d = vertex(i+1, j+1), vertex(i+1, j)
                for face in [(a, d, c), (a, c, b)]:
                    if len(set(face)) < 3:
                        continue
                    faces.append(face)
                    layers.append(layer)

    volume((0, -.5, 0), (2.55, 3.3, 2.75), 4, 8, 3)
    if shape == 'fist':
        volume((0, 3.92, 0), (3.12, 4.13, 4.13), 8, 14, 1, power=.77)
        volume((2.53, 3.38, 1.27), (.94, 2.15, 1.06), 6, 10, 2, (-68, 8, 4))
    elif shape == 'wave':
        # Two rounded groups of fingertips just above the palm, with
        # the thumb offset inward (+Z) to leave a notch at the wrist.
        volume((0, 4.34, 0), (2.16, 5.01, 4.64), 7, 12, 4, power=.74)
        for side in (-1, 1):
            volume((0, 7.91, side*2.17), (1.7, 2.82, 2.17), 6, 12, 4, power=0.9)
        volume((2.25, 5.12, 5.43), (1.42, 2.45, 1.73), 5, 8, 4, (61, 0, -8))
    elif shape == 'open':
        # Overlapping lobes leave a shallow scallop instead of ink spikes.
        volume((0, 3.9, 0), (2.28, 4.2, 4.12), 6, 12, 4, power=.76)
        for i, length in enumerate([2.59, 2.98, 2.77]):
            volume((.14, 6.38, (i-1)*2.54), (1.75, length, 1.54), 5, 10, 4)
        volume((.56, 3.9, 4.2), (1.36, 2.14, 1.24), 5, 8, 4, (49, 0, -9))

    mesh = bpy.data.meshes.new(shape)
    mesh.from_pydata(vertices, [], faces)
    mesh.update()
    assert not mesh.validate()
    # Quantize positions to 1/64 native dot and normals to signed bytes.
    points = [[*(round(v*64) for v in p.co), *(round(v*127) for v in p.normal)]
              for p in mesh.vertices]
    triangles = [[*p.vertices, layer] for p, layer in zip(mesh.polygons, layers)]
    print(shape, len(points), 'vertices', len(triangles), 'triangles')
    return dict(points=points, triangles=triangles)


target = Path(__file__).resolve().parents[2]/'src/renderer/actor/wrist-mesh.json'
target.write_text(json.dumps({s: sculpt(s) for s in ('fist', 'open', 'wave')}, separators=(',', ':'))+'\n')
