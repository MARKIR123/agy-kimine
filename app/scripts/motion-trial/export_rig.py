"""Run in Blender background mode. Original model space: X forward, Y screen-right, Z up."""
import bpy, json, sys, zlib, base64
import numpy as np
from mathutils import Vector, Matrix
from pathlib import Path
import math

out = Path(sys.argv[-1])
d = json.loads((Path(__file__).resolve().parents[2]/'src/renderer/actor/actor.json').read_text())
names, par, px = d['names'], d['parents'], d['px']
heads = np.array(d['heads'])
raw = zlib.decompress(base64.b64decode(d['blob']))
v = np.frombuffer(raw, np.uint8, count=d['nv']*24).reshape(-1,24)
p = v[:,:6].copy().view('<i2')*(1.2/32767)
tri = np.frombuffer(raw, '<u4', count=d['nf']*3, offset=d['nv']*24).reshape(-1,3)
body = ['root','hips','chest','head','armL','foreL','armR','foreR','thighL','shinL','thighR','shinR']
description = dict(root='root',hips='pelvis',chest='chest',head='head',bow='back bow',ahoge='hair tuft',skirtF='front skirt',skirtB='back skirt')
for s,side in [('L','left'),('R','right')]:
    for key,word in dict(arm='upper arm',fore='forearm',thigh='thigh',shin='lower leg',ear='ear',lock='side lock',skirt='skirt').items():
        description[key+s] = side+' '+word
for k,word in enumerate('one two three four five six seven'.split()):
    description['tail'+str(k+1)]='tail '+word
for k,word in zip('CLR',['center','left','right']):
    for seg in (1,2):
        description['hair'+k+str(seg)]=word+' hair '+('base' if seg==1 else 'tip')

def blank():
    bpy.ops.wm.read_factory_settings(use_empty=True)

def rot(k,ang):
    return Matrix.Rotation(math.radians(ang),3,'XYZ'[k])

def motion(t):
    turns = {n:Matrix.Identity(3) for n in names}
    for s,sign in [('L',1),('R',-1)]:
        turns['arm'+s] = rot(1,-7+t*sign*22) @ rot(0,sign*(-63+t*29))
        turns['fore'+s] = rot(2,t*sign*27) @ rot(0,-7*sign)
        turns['thigh'+s] = rot(1,t*sign*21)
        turns['shin'+s] = rot(1,t*(18+sign*13))
    turns['hips']=rot(2,12*t)
    turns['head']=rot(1,13*t) @ rot(0,-16*t)
    turns['chest']=rot(0,8*t)
    return turns

def export(kind, selected):
    blank()
    arm=bpy.data.armatures.new('Neon')
    rig=bpy.data.objects.new('Armature',arm)
    bpy.context.collection.objects.link(rig)
    bpy.context.view_layer.objects.active=rig
    bpy.ops.object.mode_set(mode='EDIT')
    for n in selected:
        i=names.index(n)
        b=arm.edit_bones.new(description[n])
        b.head=Vector(heads[i])
        if par[i]>=0: b.parent=arm.edit_bones[description[names[par[i]]]]
        children=[j for j,a in enumerate(par) if a==i and names[j] in selected]
        delta=(heads[children[0]]-heads[i]) if children else (heads[i]-heads[par[i]])*.5
        b.tail=Vector(heads[i]+delta)
    bpy.ops.object.mode_set(mode='OBJECT')
    mesh=bpy.data.meshes.new('Body')
    mesh.from_pydata(p.tolist(),[],tri.tolist())
    obj=bpy.data.objects.new('Body',mesh)
    bpy.context.collection.objects.link(obj)
    obj.parent=rig
    obj.modifiers.new('Skin','ARMATURE').object=rig
    groups={n:obj.vertex_groups.new(name=description[n]) for n in selected}
    remap={}
    for i in range(len(names)):
        j=i
        while names[j] not in selected: j=par[j]
        remap[i]=groups[names[j]]
    for i,row in enumerate(v):
        for joint,w in zip(row[16:20],row[20:]):
            if w: remap[int(joint)].add([i],int(w)/255,'ADD')
    folder=out/kind
    folder.mkdir(exist_ok=True)
    opts=dict(add_leaf_bones=False, use_mesh_modifiers=False, bake_anim_simplify_factor=0,
              bake_anim_use_all_actions=False,bake_anim_use_nla_strips=False)
    bpy.ops.export_scene.fbx(filepath=str(folder/'Neon.fbx'),bake_anim=False,**opts)
    scene=bpy.context.scene
    scene.frame_start=1
    scene.frame_end=9
    expected=[]
    for frame in range(1,10):
        sample=motion((frame-1)/8)
        expected.append([list(map(list,sample[n])) for n in selected])
        for n in selected:
            pb=rig.pose.bones[description[n]]
            basis=pb.bone.matrix_local.to_3x3()
            pb.rotation_quaternion=(basis.transposed() @ sample[n] @ basis).to_quaternion()
            pb.keyframe_insert('rotation_quaternion',frame=frame)
    dest=folder/'Neon-Reach.fbx'
    bpy.ops.export_scene.fbx(filepath=str(dest),bake_anim=True,**opts)
    blank()
    bpy.ops.import_scene.fbx(filepath=str(dest),anim_offset=0,use_anim=True,automatic_bone_orientation=False)
    rig=next(x for x in bpy.context.scene.objects if x.type=='ARMATURE')
    assert len(rig.pose.bones)==len(selected)
    mesh=next(x for x in bpy.context.scene.objects if x.type=='MESH')
    assert len(mesh.data.vertices)==len(v)
    recovered=[]
    for f in range(9):
        bpy.context.scene.frame_set(f+1)
        matrices=[]
        for n in selected:
            b=rig.pose.bones[description[n]]
            B=(rig.matrix_world @ b.bone.matrix_local).to_3x3().normalized()
            matrices.append(list(map(list,B @ b.matrix_basis.to_3x3() @ B.transposed())))
        recovered.append(matrices)
    err=float(np.max(np.abs(np.array(expected)-np.array(recovered))))
    print('round trip',kind,err,flush=True)
    (folder/'roundtrip.json').write_text(json.dumps(dict(names=selected,labels=[description[n] for n in selected],
        parents=[-1 if n=='root' else selected.index(names[par[names.index(n)]]) for n in selected],
        heads=[d['heads'][names.index(n)] for n in selected],expected=expected,recovered=recovered,maxErr=err)))
    assert err<.0001,err

export('full',names)
export('body',body)
