"""Shared storage convention. Units are native dots and local XYZ Euler degrees."""
import json
import subprocess
from pathlib import Path

import numpy as np
from scipy.spatial.transform import Rotation

from vision import frames, names, N


def select_device():
    import torch
    torch.set_num_threads(2)
    torch.set_num_interop_threads(1)
    try:
        free = int(subprocess.check_output(['nvidia-smi','-i','0','--query-gpu=memory.free',
                                            '--format=csv,noheader,nounits'],text=True).strip())
        print('nvidia-smi free MiB',free)
        if free >= 16000 and torch.cuda.is_available():
            torch.cuda.set_per_process_memory_fraction(.55,0)
            return 'cuda'
    except (OSError, ValueError, subprocess.CalledProcessError):
        pass
    print('Using CPU')
    return 'cpu'


def export(kind, angles, shift, bed, contacts=None):
    assert np.isfinite(angles).all() and np.isfinite(shift).all()
    motion = dict(bones=names,fps=24,frames=[])
    for i in frames:
        motion['frames'].append(dict(t=round(i/24,5),root=shift[i].round(3).tolist(),
            xyz=angles[i].round(3).tolist(),bed=round(float(bed[i]/2-160),2),
            contact=[] if contacts is None else contacts[i]))
    Path(kind+'.json').write_text(json.dumps(motion,separators=(',',':')))


def verify():
    for name in ['body','full']:
        rig = json.loads(Path(name+'/roundtrip.json').read_text())
        for k in ('expected','recovered'):
            mat = np.array(rig[k])[:,[rig['names'].index(n) for n in names]]
            a = Rotation.from_matrix(mat.reshape(-1,3,3)).as_euler('xyz',degrees=True)
            Path(name+'-'+k+'.json').write_text(json.dumps(a.reshape(len(mat),-1,3).tolist()))


if __name__ == '__main__':
    verify()
