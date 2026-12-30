"""Offline MoCapAnything V2 custom skeleton inference, without RMBG or the training dataset."""
import json
import sys
import time
from pathlib import Path

import numpy as np
from scipy.spatial.transform import Rotation
import torch
import yaml

from motion import export, select_device
from vision import N, names

repo = Path('MocapAnything-c99fb22')
C = np.eye(3)[[1,2,0]]  # renderer -> X right, Y up, Z forward
device = select_device()
torch.manual_seed(42)


@torch.inference_mode()
def encode():
    from transformers import AutoImageProcessor, Dinov2Model
    from preprocess.build_species_info import make_t5_encoder
    if not Path('image.npy').exists():
        rgb = np.load('crops.npy')
        processor = AutoImageProcessor.from_pretrained('dino',use_fast=False)
        dtype = torch.float16 if device=='cuda' else torch.float32
        model = Dinov2Model.from_pretrained('dino',dtype=dtype).eval().to(device)
        features = []
        for k in range(0,N,8):
            px = processor(images=list(rgb[k:k+8]),return_tensors='pt').pixel_values
            features.append(model(px.to(device,dtype)).last_hidden_state.cpu().half().numpy())
        np.save('image.npy',np.concatenate(features))
        del model
    embed = make_t5_encoder('t5',device)
    for kind in ('body','full'):
        data = json.loads(Path(kind+'/roundtrip.json').read_text())
        np.save(kind+'/labels.npy',embed(data['labels']))


def reference(kind):
    from preprocess.build_species_info import create_topology_edge_relations
    data = json.loads(Path(kind+'/roundtrip.json').read_text())
    parent = np.array(data['parents'])
    j = len(parent)
    edge,hop = create_topology_edge_relations(parent)
    rest = np.array(data['heads']) @ C.T
    rest -= rest[:1].copy()
    scale = abs(rest).max()
    rest /= scale
    local = C @ np.array(data['recovered'][0]) @ C.T
    r = local.copy()
    pos = rest.copy()
    ancestor = np.eye(j,dtype=bool)
    for i,p in enumerate(parent):
        if p>=0:
            pos[i] = pos[p]+r[p]@(rest[i]-rest[p])
            r[i] = r[p]@r[i]
            ancestor[i] |= ancestor[p]
    def pad(x,fill=0,square=False):
        return np.pad(x,[(0,150-j)]+([(0,150-j if square else 0)] if x.ndim>1 else []),
                      constant_values=fill)
    p = pad(pos)
    a = pad(local[:,:2].reshape(j,6))
    mask = np.zeros(150,bool)
    batch = dict(ref_position=p, joint_mask=np.arange(150)<j, ancestor_mask=pad(ancestor,False,True),
        J_valid=np.int32(j),global_scale=scale,graph_hop=pad(hop.astype('int64'),5,True),
        graph_edge=pad(edge.astype('int64'),4,True),joint_t5embed=pad(np.load(kind+'/labels.npy')),
        static_rot_joint_mask=mask,static_pos_joint_mask=mask,memory_pose=p[None],memory_rot6d=a[None],
        ref_rot6d_a=a,parent_a=pad(parent,-1),offset_a=pad(rest))
    def tensor(v):
        t = torch.as_tensor(v)
        return (t.float() if t.is_floating_point() else t)[None].to(device)
    return {k:tensor(v) for k,v in batch.items()}, [data['names'].index(n) for n in names]


@torch.inference_mode()
def infer():
    from utils.config_utils import instantiate_from_config
    from utils.transforms3d import rotation_6d_to_matrix
    cfg = yaml.safe_load((repo/'examples/custom_rig/inference.yaml').read_text(encoding='utf8'))['model']
    model = instantiate_from_config(cfg).eval()
    ckpt = torch.load('weights/video2pos2rot_epoch60.pt',map_location='cpu',weights_only=True,mmap=True)
    weights = next((ckpt[k] for k in ('model_state','model','model_state_dict','state_dict') if k in ckpt),ckpt)
    model.load_state_dict({k.removeprefix('module.'):v for k,v in weights.items()})
    del ckpt,weights
    model = model.to(device)
    features = torch.from_numpy(np.load('image.npy')).float().to(device)
    tracks = np.load('tracks.npz')
    # MoCapAnything returns only root-relative rotations. Share the measured pelvis translation.
    pelvis = tracks['targets'][:,1]
    shift = np.c_[np.zeros(N),(pelvis-pelvis[0])/[2,-2]]
    for kind in ('body','full'):
        batch,body = reference(kind)
        batch.update(species=['Neon'],ref_image_embed=features[:1])
        length = 32
        out = np.zeros((N,len(body),6))
        total = np.zeros((N,1,1))
        for start in list(range(0,N-length,24))+[N-length]:
            end = start+length
            batch.update(position=batch['memory_pose'].expand(-1,length,-1,-1).contiguous(),
                rot6d_a=batch['memory_rot6d'].expand(-1,length,-1,-1).contiguous(),
                image_embed=features[None,start:end])
            pred = model(batch,attention_kwargs=dict(cfg['attention_kwargs'],seq_len=length))
            w = np.minimum(np.arange(length)+1,np.arange(length,0,-1))[:,None,None]
            out[start:end] += pred['pred_rot6d'][0,:,body].cpu().numpy()*w
            total[start:end] += w
        rot = C.T @ rotation_6d_to_matrix(torch.from_numpy(out/total)).numpy() @ C
        euler = Rotation.from_matrix(rot.reshape(-1,3,3)).as_euler('xyz',degrees=True).reshape(N,-1,3)
        export(kind,euler,shift,tracks['bed'])
        print(kind, 'hips and arms at 48', euler[48,[1,4,6]].round(1))


if __name__=='__main__':
    t0 = time.monotonic()
    (encode if sys.argv[1]=='encode' else infer)()
    print('seconds',time.monotonic()-t0,'peak MB',torch.cuda.max_memory_reserved()/2**20)
