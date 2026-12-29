import '../../src/renderer/actor/live.js';
import '../../src/renderer/actor/frame.js';
import { sleepPose } from '../../src/renderer/actor/sleep-pose.ts';

function canvas(width, height) {
  const cv = document.createElement('canvas');
  cv.width = width;
  cv.height = height;
  const c = cv.getContext('2d');
  c.imageSmoothingEnabled = false;
  return c;
}

async function bed(layers) {
  if (layers?.w === 128 && layers.h === 66) {
    const load = async url => {
      const img = new Image();
      img.src = url;
      await img.decode();
      if (img.width !== layers.w || img.height !== layers.h) throw Error('Nest dimensions disagree');
      return img;
    };
    return { back:await load(layers.back), front:await load(layers.front) };
  }
  console.log('Using the temporary 116 × 52 nest');
  const back = canvas(128,66), front = canvas(128,66);
  for (const c of [back, front]) {
    c.fillStyle = '#ffe4cd';
    c.beginPath();
    c.ellipse(64,40,58,26,0,0,Math.PI*2);
    c.fill();
    c.globalCompositeOperation = c === back ? 'source-over' : 'destination-out';
    c.fillStyle = '#645675';
    c.beginPath();
    c.ellipse(64,32,50,13,0,0,Math.PI*2);
    c.fill();
  }
  front.clearRect(0,0,128,32);
  return { back:back.canvas, front:front.canvas };
}

function sleeping(frame, data, kind, {back, front}) {
  const c = canvas(144,112);
  const bx = (144-back.width)/2, by = 112-back.height;
  const dx = kind === 'side' ? -20 : -26;
  const dy = kind === 'side' ? -69 : -68;
  const actor = frame.draw(sleepPose(data, kind));
  const layer = canvas(frame.W, frame.H);
  const over = new ImageData(frame.W, frame.H);
  const rim = canvas(144,112);
  rim.drawImage(front,bx,by);
  const alpha = rim.getImageData(0,0,144,112).data;
  const hairDepth = kind === 'side' ? 9 : 20;
  const sleeves = [data.G.top, data.G.cuff, data.G.hand];
  // Once a column reaches the rim, hide everything underneath it, even
  // where the curved bottom edge becomes transparent again.
  for (let x = 0; x < frame.W; x++) {
    const u = x+dx;
    let covered = false;
    for (let y = 0; y < frame.H; y++) {
      const v = y+dy;
      if (u >= 0 && u < 144 && v >= 0 && v < 112 && alpha[4*(v*144+u)+3]) covered = true;
      const k = 4*(y*frame.W+x);
      if (!covered || !actor.data[k+3]) continue;
      const {part, depth} = frame.sample(x,y);
      if (part === data.G.tail || (part === data.G.back && depth > hairDepth) ||
          (sleeves.includes(part) && depth > 14)) {
        over.data.set(actor.data.subarray(k,k+4),k);
      } else {
        actor.data[k+3] = 0;
      }
    }
  }
  // Compositing the rim creates a new silhouette where the hand used to
  // overlap the dress. Use the model's outline on that boundary too.
  const ink = data.tones[0][data.hex.indexOf(data.lines.ink)];
  const neighbors = [-4, 4, -4*frame.W, 4*frame.W];
  for (let k = 0; k < over.data.length; k += 4) {
    if (over.data[k+3] && neighbors.some(d => !actor.data[k+d+3])) over.data.set(ink,k);
  }
  c.drawImage(back,bx,by);
  layer.putImageData(actor,0,0);
  c.drawImage(layer.canvas,dx,dy);
  c.drawImage(rim.canvas,0,0);
  layer.putImageData(over,0,0);
  c.drawImage(layer.canvas,dx,dy);
  return c.canvas;
}

export async function capture(data, layers) {
  const nest = await bed(layers);
  const frame = await window.ActorFrame(data,{width:224,height:224});
  const idle = canvas(144,144);
  idle.putImageData(frame.draw({t:0}),-40,-40);
  const b = sleeping(frame,data,'prone',nest);
  frame.dispose();

  // The renderer projects the stamp's horizontal tangent to choose its
  // width. After the quarter turn that tangent points up. Swap the local
  // axes for the skirt stars in the side view only.
  const stamps = data.stamps.map(s => data.names[s.b[0]] === 'hips'
    ? { ...s, t:s.u.map(v => -v), u:s.t } : s);
  const sideFrame = await window.ActorFrame({...data, stamps},{width:224,height:224});
  const a = sleeping(sideFrame,data,'side',nest);
  sideFrame.dispose();

  const sheet = canvas(1728,1248);
  for (const [j,color] of ['#252337','#f9f4ed'].entries()) {
    const y = j*624;
    sheet.fillStyle = color;
    sheet.fillRect(0,y,1728,624);
    sheet.fillStyle = j ? '#474358' : '#eee6ff';
    sheet.font = 'bold 24px "Microsoft YaHei", sans-serif';
    for (const [i,img] of [a,b,idle.canvas].entries()) {
      const x = i*576;
      sheet.fillText(['A   侧蜷','B   趴睡','站姿对照'][i],x+42,y+50);
      sheet.drawImage(img,x,y+592-img.height*4,img.width*4,img.height*4);
    }
  }
  return {
    'sleep-still-a':a.toDataURL(), 'sleep-still-b':b.toDataURL(),
    'sleep-still':sheet.canvas.toDataURL(),
  };
}
