import { visiblePixel } from '../../src/renderer/actor/placement.ts';
import { Sleep, SLEEP } from '../../src/renderer/stage/sleep.ts';
import { Temper } from '../../src/renderer/stage/temper.ts';
import { MoodEngine } from '../../src/renderer/stage/mood.ts';
import { loadNest } from '../../src/renderer/actor/nest.ts';
import { pick } from '../../src/renderer/actor/pickup.ts';
import { GrabPlayer } from '../../src/renderer/actor/grab.ts';

const names = { awake:'醒着', drowsy:'打瞌睡', nesting:'拖窝', asleep:'睡着了',
  waking:'自己睡醒', grumpy:'起床气', packing:'收窝' };

export class SleepStage {
  constructor(data, frame, layer, grudge = 0) {
    this.data = data;
    this.frame = frame;
    this.layer = layer;
    this.now = 0;
    this.speed = 1;
    this.mood = new MoodEngine();
    this.temper = new Temper(this.mood,null,this.now);
    this.temper.grudge = grudge;
    this.jump('light');
  }

  jump(key, pose = 'curl') {
    const s = this.sleep = new Sleep();
    const t = this.now;
    this.player = this.press = this.output = null;
    this.layer.clear();
    this.mood.restore({...this.mood.mood, energy:40});
    this.touched = t-SLEEP.drowsyIdle;
    if (key === 'drowsy' || key === 'nesting') {
      s.update(t-(key === 'nesting' ? SLEEP.nod : 0),this.input());
    } else {
      s.startAsleep(t,pose);
      if (key === 'deep') s.since -= SLEEP.deepen;
      if (key === 'waking' || key === 'packing') {
        this.mood.restore({...this.mood.mood, energy:SLEEP.wakeEnergy});
        s.update(t-(key === 'packing' ? SLEEP.waking : 0),this.input());
      }
    }
    this.advance(0);
  }

  input() {
    return { energy:this.mood.mood.energy, idleMs:this.now-this.touched,
      blocked:!!this.player, grumpyMs:this.temper.grumpyMs };
  }

  advance(ms) {
    this.now += ms*this.speed;
    const s = this.sleep;
    this.temper.tick(this.now,s.sleeping);
    if (this.player?.swing.dizzy) s.shake(this.now);
    const phase = s.phase;
    s.update(this.now,this.input());
    if (s.phase === 'awake' && phase !== 'awake') this.touched = this.now;
    for (const ev of s.takeEvents()) this.temper.apply(ev,this.now);
  }

  get status() {
    const s = this.sleep;
    if (!s.sleeping) return names[s.phase];
    const pose = s.pose === 'side' ? '侧蜷' : s.pose==='curl' ? '蜷睡' : '趴睡';
    return (s.held ? '被拎起' : s.roused ? '半醒' : s.depth >= 1 ? '沉睡' : '浅睡')
      + ' · ' + pose + ' · 再戳 ' + (s.pokesNeeded-s.pokes) + ' 下会醒';
  }

  get key() {
    const s = this.sleep;
    return s.sleeping ? (s.depth >= 1 ? 'deep' : 'light') : s.phase;
  }

  draw(point, reduced, light, speech) {
    return this.output = this.layer.render(this.data,this.frame,this.sleep,this.now,reduced,light,this.player,point,speech);
  }

  down(x,y,point) {
    if (!this.output || !visiblePixel(this.output,x,y)) return false;
    const { dx,dy } = this.output;
    const a = pick(this.data,this.frame,{x:x-dx,y:y-dy});
    if (!a) return false;
    const s = this.sleep;
    if (!s.inNest) {
      if (s.phase === 'drowsy') s.interrupt(this.now);
      this.touched = this.now;
      return false;
    }
    const origin = { x:dx+(this.frame.W-128)/2, y:dy+(this.frame.H-144)/2 };
    this.press = { anchor:{...a,x,y,origin}, point, side:x<64 ? -1 : 1, stroked:false };
    return true;
  }

  move(dx,dy) {
    if (!this.press) return;
    const { anchor,point,side } = this.press;
    if (this.player) return;
    const d = Math.hypot(dx,dy);
    if (Math.abs(dy)>10 || (d>12 && !visiblePixel(this.output,anchor.x+dx,anchor.y+dy))) {
      this.sleep.lift(this.now);
      this.player = new GrabPlayer(this.data,anchor,this.now,point);
    } else if (d>3) {
      this.press.stroked = true;
      this.sleep.stroke(this.now,side);
    }
  }

  up(hard = false, cancel = false) {
    if (this.player) {
      this.sleep.putDown(this.now,hard);
      this.player = null;
    } else if (!cancel && this.press && !this.press.stroked) {
      this.sleep.poke(this.now,this.press.side);
    }
    if (this.sleep.phase==='nesting' && this.press && !cancel) this.sleep.interrupt(this.now);
    this.press = null;
    this.advance(0);
  }
}

export { loadNest };
