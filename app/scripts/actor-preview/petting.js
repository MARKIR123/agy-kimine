import { PET, Petting, contact } from '../../src/renderer/stage/petting.ts';
import { RoamController } from '../../src/renderer/stage/roam.ts';
import { walkDistance } from '../../src/shared/walk.ts';

// The stage replaces the desktop walk IPC. Target selection, settling and
// the trip home all go through the real controller.
export class PetStage {
  x = 0;
  room = 100;
  dir = null;
  walk = null;
  constructor(random=Math.random) {
    this.pet = new Petting(random);
    this.roam = new RoamController({
      getGeometry:()=>({homeX:0,currentX:this.x,workArea:{x:-this.room,y:0,width:2*this.room+128,height:144},
        winWidth:128,scale:1}),
      setWalking:dir=>{this.dir=dir;},
      setHome:()=>{},
      cancelWalk:()=>{this.walk?.done('cancelled');this.walk=null;},
      walkTo:(target,speed)=>new Promise(done=>{this.walk={target,speed,done,start:this.x,time:0};}),
    });
  }

  start(now,x,y) {
    this.roam.catchUp(now);
    this.pet.start(now,contact({x,y}).zone,{x,y});
  }
  move(now,x,y) {
    if (this.pet.rubbing && (x!==this.pet.point.x || y!==this.pet.point.y))
      this.pet.move(now,contact({x,y}).zone,{x,y});
  }
  tick(now,dt,reduced) {
    const p=this.pet;
    this.roam.updatePet(now,p,reduced);
    this.roam.update(now,{wantsRoam:false,dnd:false,interacting:p.rubbing});
    const before=this.x;
    if (this.walk) {
      const {target,speed,done,start}=this.walk;
      const d=target-start;
      const step=walkDistance(Math.abs(d),speed,this.walk.time+=dt/1000);
      if (Math.abs(d)<=step) {
        this.x=target;
        this.walk=null;
        done('arrived');
      } else this.x=start+Math.sign(d)*step;
    }
    const anim=p.phase==='hiss' ? 'hiss' : p.phase==='shake' ? 'pet_annoyed'
      : p.phase!=='idle' ? 'pet_enjoy' : this.dir ? 'walk_'+this.dir : 'idle';
    return {anim,restSide:this.roam.restSide,pet:p.phase==='idle'?undefined:p,
      walkDeltaNative:Math.abs(this.x-before)};
  }
  get status() {
    const p=this.pet;
    const feel=p.warning?'不耐烦':p.annoyed?'躲开':p.resisting?'嘴硬':p.comfort>=.96?'融化'
      :p.comfort>=PET.smile/PET.melt?'眯眼笑':p.comfort>=PET.relax/PET.melt?'放松':'轻蹭';
    const label={touch:feel,release:'回神',shake:'甩头',hiss:'哈气',idle:{
      home:'待机',walking_out:'走开',lingering:'歇一会儿',walking_home:'回家',
    }[this.roam.phase]}[p.phase];
    return '舒适度 '+Math.round(p.comfort*100)+'%　距不耐烦 '+(p.warningInMs/1000).toFixed(1)+' 秒　'+label;
  }
}
