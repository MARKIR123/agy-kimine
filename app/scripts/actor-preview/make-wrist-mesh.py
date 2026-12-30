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
        volume((3.05, 3.25, 1.82), (1.21, 2.5, 1.22), 6, 10, 2, (-61, 15, 4))
    elif shape == 'open':
        volume((0, 3.08, 0), (1.94, 3.33, 4.08), 6, 12, 4, power=.70)
        for i, length in enumerate([3.79, 5.18, 5.76, 4.84]):
            volume((.18, 5.12+length/2, (i-1.5)*2.25),
                   (1.16, length/2+.42, 1.02), 5, 8, 4, ((i-1.5)*6, 0, -4), power=.94)
        volume((.56, 4.1, 4.67), (1.36, 2.8, 1.32), 5, 8, 4, (37, 0, -9))

    mesh = bpy.data.meshes.new(shape)
    mesh.from_pydata(vertices, [], faces)
    mesh.update()
    assert not mesh.validate()
    # 1/64 dot positions, signed byte normals. Front-only UV marks never
    # transfer to the back of a fist.
    points = [[*(round(v*64) for v in p.co), *(round(v*127) for v in p.normal)]
              for p in mesh.vertices]
    triangles = [[*p.vertices, 0 if layer == 1 and p.normal.x < 0 else layer]
                 for p, layer in zip(mesh.polygons, layers)]
    print(shape, len(points), 'vertices', len(triangles), 'triangles')
    return dict(points=points, triangles=triangles)


target = Path(__file__).resolve().parents[2]/'src/renderer/actor/wrist-mesh.json'
target.write_text(json.dumps({s: sculpt(s) for s in ('fist', 'open')}, separators=(',', ':'))+'\n')
