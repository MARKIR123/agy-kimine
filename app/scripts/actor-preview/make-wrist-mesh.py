"""Blender --background --factory-startup --python make-wrist-mesh.py

Local dots: +X out of the palm, +Y wrist to knuckles, +Z thumb.
Export a single side. The rigid wrist transform mirrors it at draw time.
"""
import json
import math
from pathlib import Path

import bpy
from mathutils import Euler, Vector
from mathutils.bvhtree import BVHTree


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
                if layer == 4 and center[1] > 6:
                    # Taper the final two dots to leave a notch at either side.
                    z *= 1-.25*max(0, min(1, (y+center[1]-8.55)/.9))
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
    elif shape == 'open':
        volume((0, 3.08, 0), (1.94, 3.33, 4.08), 6, 12, 4, power=.70)
        for i, length in enumerate([4.91, 5.84, 5.05]):
            volume((.18, 5.12+length/2, (i-1)*3.03),
                   (1.26, length/2+.42, 1.42), 6, 8, 4, (i-1, 0, -4), power=.88)
        volume((.56, 3.86, 4.35), (1.36, 2.37, 1.25), 5, 8, 4, (37, 0, -9))

    mesh = bpy.data.meshes.new(shape)
    mesh.from_pydata(vertices, [], faces)
    mesh.update()
    assert not mesh.validate()
    # Anchor creases on the quantized surface actually drawn at runtime.
    points = [[*(round(v*64) for v in p.co), *(round(v*127) for v in p.normal)]
              for p in mesh.vertices]
    triangles = [[*p.vertices, layer] for p, layer in zip(mesh.polygons, layers)]
    surface = BVHTree.FromPolygons([Vector(p[:3])/64 for p in points], faces, all_triangles=True)
    creases = []

    def crease(edge, inside, flank=0, thumb=False):
        anchors, normal = [], Vector((0, 0, 0))
        for y, z in (edge, inside):
            origin = (z, y, 10*flank) if flank else (10, y, z)
            direction = (0, 0, -flank) if flank else (-1, 0, 0)
            point, n, _, _ = surface.ray_cast(origin, direction)
            assert point is not None
            anchors.append([round(v, 4) for v in point])
            normal += n
            if shape == 'open':
                # A gap faces midway between the two finger walls.
                opposite = math.copysign(3.03-abs(z), z)
                _, other, _, _ = surface.ray_cast((10, y, opposite), (-1, 0, 0))
                if other is not None:
                    normal += other
        creases.append(dict(anchors=anchors, normal=[round(v, 4) for v in normal.normalized()],
                            facing=.87 if flank else .38, thumb=thumb))

    if shape == 'fist':
        for z in (-1.49, 1.49):
            crease((6.94, z), (5.18, z))
        # Side folds become visible as the front rolls away.
        for side in (-1, 1):
            crease((6.65, .55), (4.71, .55), side)
        crease((2.62, 2.73), (2.95, .65), thumb=True)
    else:
        for z in (-1.24, 1.24):
            crease((8.41, z), (6.25, z))
    print(shape, len(points), 'vertices', len(triangles), 'triangles')
    return dict(points=points, triangles=triangles, creases=creases)


target = Path(__file__).resolve().parents[2]/'src/renderer/actor/wrist-mesh.json'
target.write_text(json.dumps({s: sculpt(s) for s in ('fist', 'open')}, separators=(',', ':'))+'\n')
