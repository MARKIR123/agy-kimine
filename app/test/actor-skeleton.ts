import actor from '../src/renderer/actor/actor.json';
import type { ActorPose } from '../src/renderer/actor/types.js';
import { composeBone, scaleLayers } from '../src/renderer/actor/rig.js';
import { identity, rotations, type Quat } from '../src/renderer/actor/rotation.js';

export const head=(name:string)=>actor.heads[actor.names.indexOf(name)].map(x=>x/actor.px);
export const distance=(a:number[],b:number[])=>Math.hypot(...a.map((v,i)=>v-b[i]));
function matrix([x,y,z,w]:Quat) {
  return [1-2*(y*y+z*z),2*(x*y-w*z),2*(x*z+w*y),
    2*(x*y+w*z),1-2*(x*x+z*z),2*(y*z-w*x),
    2*(x*z-w*y),2*(y*z+w*x),1-2*(x*x+y*y)];
}

// Same hanging-arm bind, local translations and inherited scale as live.js.
export function skeleton(p:ActorPose) {
  const angles=rotations([['armL',0,-63],['armR',0,63],['armL',1,-7],['armR',1,-7],
    ['foreL',0,-7],['foreR',0,7],...p.turns??[]]);
  const scales=scaleLayers(p.scales);
  const joints=new Map<string,ReturnType<typeof composeBone>>();
  function joint(name:string):ReturnType<typeof composeBone> {
    if (!joints.has(name)) {
      const parent=actor.parents[actor.names.indexOf(name)];
      const move=[0,0,0];
      for(const [bone,,,up=0,x=0] of p.turns??[]) if(bone===name){
        move[0]+=x/actor.px;
        move[2]+=up/actor.px;
      }
      joints.set(name,composeBone(parent<0?null:joint(actor.names[parent]),head(name),
        matrix(angles.get(name)??identity),move,scales.get(name)));
    }
    return joints.get(name)!;
  }
  return (name:string,v=head(name))=>{
    const {r,t}=joint(name);
    return [0,1,2].map(i=>t[i]+r[i*3]*v[0]+r[i*3+1]*v[1]+r[i*3+2]*v[2]);
  };
}
