import type { AtlasJson } from '../sprites/atlas.js';
import {
  applyPixelLighting,
  createLightingScratch,
  DEFAULT_LIGHTING_PARAMS,
  type LightingParams,
  type LightMode,
  type TimePreset,
} from '../pixelfx/lighting.js';
import { DEFAULT_PHYSICS_PARAMS, type PhysicsParams } from '../pixelfx/chains.js';
import { PixelPhysicsSim, type DeformOutput } from './physics.js';
import {
  buildIdleSourcesFromAtlas,
  decodeDepthFromRgba,
  selectSourceDepthMap,
  type ConcreteDepthSourceId,
  type DepthSourceId,
  type IdleFrameSource,
} from './regions.js';

const SANDBOX_W = 140;
const SANDBOX_H = 156;
const PAD_X = 10;
const PAD_Y = 8;

// Dev-only optional depth map URLs (panel.ts is dynamically imported only inside `import.meta.env.DEV`,
// so production builds tree-shake this module completely).
const DEV_DEPTH_URLS: Record<string, string> = import.meta.glob(
  '../../../../art/source/puppet/base/idle-*.depth*.png',
  { query: '?url', import: 'default', eager: true },
) as Record<string, string>;

async function loadImageDepth(
  url: string,
  expectedW: number,
  expectedH: number,
): Promise<Float32Array | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = expectedW;
        c.height = expectedH;
        const ctx = c.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(img, 0, 0, expectedW, expectedH);
        const data = ctx.getImageData(0, 0, expectedW, expectedH).data;
        resolve(decodeDepthFromRgba(data, expectedW, expectedH));
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

export class PhysicsLightingSpikeView {
  readonly element: HTMLDivElement;

  private readonly sources: IdleFrameSource[];
  private readonly breathMs: number;
  private readonly sim = new PixelPhysicsSim();
  private readonly physicsParams: PhysicsParams = { ...DEFAULT_PHYSICS_PARAMS };
  private readonly lightingParams: LightingParams = { ...DEFAULT_LIGHTING_PARAMS };

  private readonly workW: number;
  private readonly workH: number;
  private readonly deformOut: DeformOutput;
  private readonly lightingScratch;

  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly offCanvas: HTMLCanvasElement;
  private readonly offCtx: CanvasRenderingContext2D;
  private readonly offImageData: ImageData;
  private readonly perfEl: HTMLDivElement;

  private rafId: number | null = null;
  private lastTickAt = 0;
  private startAt = 0;
  private dragPointerId: number | null = null;
  private dragOffsetX = 0;
  private dragOffsetY = 0;
  private mouseSandboxX = 40;
  private mouseSandboxY = 38;
  private shakeTimerMs = 0;

  private emaPhysMs = 0;
  private emaLightMs = 0;
  private frameCounter = 0;

  constructor(atlas: AtlasJson, atlasData: ImageData) {
    this.sources = buildIdleSourcesFromAtlas(atlas, atlasData);
    this.breathMs = atlas.puppet?.rig.base.idle?.ms ?? 650;

    const baseW = this.sources[0]?.width ?? 87;
    const baseH = this.sources[0]?.height ?? 130;
    this.workW = baseW + PAD_X * 2;
    this.workH = baseH + PAD_Y * 2;

    this.deformOut = {
      width: this.workW,
      height: this.workH,
      padX: PAD_X,
      padY: PAD_Y,
      rgba: new Uint8ClampedArray(this.workW * this.workH * 4),
      regions: new Uint8Array(this.workW * this.workH),
      emissive: new Uint8Array(this.workW * this.workH),
      depth: new Float32Array(this.workW * this.workH),
    };
    this.lightingScratch = createLightingScratch(this.workW, this.workH);

    // Kick off async dev-mode loading of idle-{0,1}.depth-{a,b,c}.png if generated
    void this.loadDevDepthMaps();

    // Default centered resting position on sandbox floor
    const restX = Math.floor((SANDBOX_W - baseW) / 2);
    const restY = SANDBOX_H - baseH - 4;
    this.sim.reset(restX, restY);

    this.element = document.createElement('div');
    this.element.className = 'px-spike-root';

    // Interactive native-pixel sandbox canvas
    const stageWrap = document.createElement('div');
    stageWrap.className = 'px-spike-stage-wrap';

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'px-spike-canvas';
    this.canvas.width = SANDBOX_W;
    this.canvas.height = SANDBOX_H;
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('Failed to create 2D context for spike canvas');
    this.ctx = ctx;

    this.offCanvas = document.createElement('canvas');
    this.offCanvas.width = this.workW;
    this.offCanvas.height = this.workH;
    const offCtx = this.offCanvas.getContext('2d');
    if (!offCtx) throw new Error('Failed to create offscreen context for spike');
    this.offCtx = offCtx;
    this.offImageData = offCtx.createImageData(this.workW, this.workH);

    const hint = document.createElement('div');
    hint.className = 'px-spike-hint';
    hint.textContent = '拖猫甩动·松手下落 · 移鼠标打光 (Z<0背光)';

    this.perfEl = document.createElement('div');
    this.perfEl.className = 'px-spike-perf';
    this.perfEl.textContent = '物理 --ms · 光照 --ms';

    stageWrap.append(this.canvas, hint, this.perfEl);

    // Controls container
    const controls = document.createElement('div');
    controls.className = 'px-spike-controls';

    // Row 1: Action triggers
    const actionRow = document.createElement('div');
    actionRow.className = 'px-spike-row';
    actionRow.append(
      this.makeButton('抛起下落', () => this.sim.toss(2.6, -8.8)),
      this.makeButton('左右甩动', () => {
        this.shakeTimerMs = 650;
      }),
      this.makeButton('重置', () => {
        this.shakeTimerMs = 0;
        this.sim.reset(restX, restY);
      }),
    );

    // Row 2: Height-map source switcher (距离变换 / A / B / C)
    const depthRow = document.createElement('div');
    depthRow.className = 'px-spike-row';
    const depthButtons: Partial<Record<DepthSourceId, HTMLButtonElement>> = {};
    const syncDepthButtons = (): void => {
      for (const [id, b] of Object.entries(depthButtons)) {
        b?.classList.toggle('px-spike-chip--on', this.lightingParams.depthSource === id);
      }
    };
    const makeDepthBtn = (id: DepthSourceId, label: string): HTMLButtonElement => {
      const btn = this.makeButton(label, () => {
        this.lightingParams.depthSource = id;
        syncDepthButtons();
      });
      btn.classList.add('px-spike-chip');
      depthButtons[id] = btn;
      return btn;
    };
    depthRow.append(
      makeDepthBtn('distance', '距离变换'),
      makeDepthBtn('a', 'A三视图'),
      makeDepthBtn('b', 'B深度AI'),
      makeDepthBtn('c', 'C混合'),
    );
    syncDepthButtons();

    // Row 3: Feature toggles
    const toggleRow = document.createElement('div');
    toggleRow.className = 'px-spike-row';
    toggleRow.append(
      this.makeToggle('物理', this.physicsParams.enabled, (v) => {
        this.physicsParams.enabled = v;
      }),
      this.makeToggle('光照', this.lightingParams.enabled, (v) => {
        this.lightingParams.enabled = v;
      }),
      this.makeToggle('自投影', this.lightingParams.selfShadow, (v) => {
        this.lightingParams.selfShadow = v;
      }),
      this.makeToggle('边缘光', this.lightingParams.rimLight, (v) => {
        this.lightingParams.rimLight = v;
      }),
      this.makeToggle('网点', this.lightingParams.bayerDither, (v) => {
        this.lightingParams.bayerDither = v;
      }),
      this.makeToggle('霓虹思考', this.lightingParams.neonThinking, (v) => {
        this.lightingParams.neonThinking = v;
      }),
    );

    // Row 4: Light mode & time presets
    const lightRow = document.createElement('div');
    lightRow.className = 'px-spike-row';
    const modeButtons: Partial<Record<LightMode, HTMLButtonElement>> = {};
    const timeButtons: Partial<Record<TimePreset, HTMLButtonElement>> = {};

    const syncLightButtons = (): void => {
      for (const [m, b] of Object.entries(modeButtons)) {
        b?.classList.toggle('px-spike-chip--on', this.lightingParams.mode === m);
      }
      for (const [t, b] of Object.entries(timeButtons)) {
        b?.classList.toggle(
          'px-spike-chip--on',
          this.lightingParams.mode === 'preset' && this.lightingParams.timePreset === t,
        );
      }
    };

    const makeModeBtn = (mode: LightMode, label: string): HTMLButtonElement => {
      const btn = this.makeButton(label, () => {
        this.lightingParams.mode = mode;
        syncLightButtons();
      });
      btn.classList.add('px-spike-chip');
      modeButtons[mode] = btn;
      return btn;
    };

    const makeTimeBtn = (preset: TimePreset, label: string): HTMLButtonElement => {
      const btn = this.makeButton(label, () => {
        this.lightingParams.mode = 'preset';
        this.lightingParams.timePreset = preset;
        syncLightButtons();
      });
      btn.classList.add('px-spike-chip');
      timeButtons[preset] = btn;
      return btn;
    };

    lightRow.append(
      makeModeBtn('mouse', '鼠标光'),
      makeTimeBtn('day', '白天'),
      makeTimeBtn('dusk', '黄昏'),
      makeTimeBtn('night', '夜晚'),
    );
    syncLightButtons();

    // Row 5: Parameter sliders
    const sliders = document.createElement('div');
    sliders.className = 'px-spike-sliders';
    sliders.append(
      this.makeSlider('光源Z', -50, 70, 2, this.lightingParams.lightZ, (v) => {
        this.lightingParams.lightZ = v;
      }, (v) => `${v >= 0 ? '+' : ''}${v}`),
      this.makeSlider('法线', 0, 1.8, 0.05, this.lightingParams.normalStrength, (v) => {
        this.lightingParams.normalStrength = v;
      }, (v) => v.toFixed(2)),
      this.makeSlider('位移', 1, 10, 1, this.physicsParams.maxDisplacement, (v) => {
        this.physicsParams.maxDisplacement = v;
      }, (v) => `${v}px`),
      this.makeSlider('刚度', 0.05, 0.6, 0.01, this.physicsParams.stiffness, (v) => {
        this.physicsParams.stiffness = v;
      }, (v) => v.toFixed(2)),
      this.makeSlider('阻尼', 0.6, 0.97, 0.01, this.physicsParams.damping, (v) => {
        this.physicsParams.damping = v;
      }, (v) => v.toFixed(2)),
    );

    controls.append(actionRow, depthRow, toggleRow, lightRow, sliders);
    this.element.append(stageWrap, controls);

    this.bindPointerEvents();
  }

  private async loadDevDepthMaps(): Promise<void> {
    const entries = Object.entries(DEV_DEPTH_URLS);
    if (entries.length === 0) return;

    const findUrl = (frameIdx: number, suffix: string): string | undefined => {
      const target = `/idle-${frameIdx}.${suffix}.png`;
      for (const [k, url] of entries) {
        if (k.endsWith(target)) return url;
      }
      return undefined;
    };

    await Promise.all(
      this.sources.map(async (src, idx) => {
        const maps: Partial<Record<ConcreteDepthSourceId, Float32Array>> = {};
        const pairs: Array<[ConcreteDepthSourceId, string | undefined]> = [
          ['a', findUrl(idx, 'depth-a')],
          ['b', findUrl(idx, 'depth-b')],
          ['c', findUrl(idx, 'depth-c') ?? findUrl(idx, 'depth')],
        ];
        for (const [id, url] of pairs) {
          if (!url) continue;
          const decoded = await loadImageDepth(url, src.width, src.height);
          if (decoded) maps[id] = decoded;
        }
        src.depthMaps = maps;
      }),
    );
  }

  start(): void {
    if (this.rafId !== null) return;
    this.startAt = performance.now();
    this.lastTickAt = this.startAt;
    const loop = (now: number): void => {
      this.tick(now);
      this.rafId = requestAnimationFrame(loop);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  stop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.dragPointerId = null;
    this.sim.endDrag();
  }

  private getSandboxBounds() {
    const baseW = this.sources[0]?.width ?? 87;
    const baseH = this.sources[0]?.height ?? 130;
    return {
      minX: 4,
      maxX: SANDBOX_W - baseW - 4,
      minY: 4,
      floorY: SANDBOX_H - baseH - 4,
    };
  }

  private clientToSandbox(e: PointerEvent): [number, number] {
    const rect = this.canvas.getBoundingClientRect();
    const sx = ((e.clientX - rect.left) / Math.max(1, rect.width)) * SANDBOX_W;
    const sy = ((e.clientY - rect.top) / Math.max(1, rect.height)) * SANDBOX_H;
    return [sx, sy];
  }

  private bindPointerEvents(): void {
    this.canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const [sx, sy] = this.clientToSandbox(e);
      this.mouseSandboxX = sx;
      this.mouseSandboxY = sy;
      this.dragPointerId = e.pointerId;
      this.dragOffsetX = sx - this.sim.bodyX;
      this.dragOffsetY = sy - this.sim.bodyY;
      this.shakeTimerMs = 0;
      this.sim.beginDrag(this.sim.bodyX, this.sim.bodyY);
      try {
        this.canvas.setPointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
      e.stopPropagation();
    });

    this.canvas.addEventListener('pointermove', (e) => {
      const [sx, sy] = this.clientToSandbox(e);
      this.mouseSandboxX = sx;
      this.mouseSandboxY = sy;
      if (this.dragPointerId === e.pointerId) {
        this.sim.moveDrag(sx - this.dragOffsetX, sy - this.dragOffsetY);
        e.stopPropagation();
      }
    });

    const release = (e: PointerEvent): void => {
      if (this.dragPointerId !== e.pointerId) return;
      this.dragPointerId = null;
      this.sim.endDrag();
      try {
        this.canvas.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
    };
    this.canvas.addEventListener('pointerup', release);
    this.canvas.addEventListener('pointercancel', release);
  }

  private tick(now: number): void {
    const dtMs = Math.max(4, Math.min(40, now - this.lastTickAt));
    this.lastTickAt = now;

    const bounds = this.getSandboxBounds();
    if (this.shakeTimerMs > 0) {
      this.shakeTimerMs = Math.max(0, this.shakeTimerMs - dtMs);
      const center = (bounds.minX + bounds.maxX) * 0.5;
      const phase = (650 - this.shakeTimerMs) / 75;
      const amp = 18 * (this.shakeTimerMs / 650);
      this.sim.beginDrag(center + Math.sin(phase) * amp, bounds.floorY);
      if (this.shakeTimerMs === 0) {
        this.sim.endDrag();
      }
    }

    const breathIdx =
      this.sources.length > 1
        ? Math.floor((now - this.startAt) / Math.max(100, this.breathMs)) %
          this.sources.length
        : 0;
    const src = this.sources[breathIdx];
    if (!src) return;

    const activeSrcDepth = selectSourceDepthMap(src, this.lightingParams.depthSource);

    // 1. Physics step + nearest-neighbor deformation (RGBA + height map warped together!)
    const t0 = performance.now();
    this.sim.step(dtMs, this.physicsParams, bounds);
    this.sim.deform(src, this.physicsParams, this.deformOut, activeSrcDepth);
    const t1 = performance.now();

    // 2. Pixel 2.5D ramp lighting
    this.lightingParams.lightX = this.mouseSandboxX - (this.sim.bodyX - PAD_X);
    this.lightingParams.lightY = this.mouseSandboxY - (this.sim.bodyY - PAD_Y);
    this.lightingParams.timeMs = now;
    applyPixelLighting(
      this.deformOut.rgba,
      this.deformOut.emissive,
      this.workW,
      this.workH,
      this.lightingParams,
      this.lightingScratch,
      undefined,
      activeSrcDepth ? (this.deformOut.depth ?? null) : null,
    );
    const t2 = performance.now();

    const physMs = t1 - t0;
    const lightMs = t2 - t1;
    this.emaPhysMs = this.emaPhysMs === 0 ? physMs : this.emaPhysMs * 0.85 + physMs * 0.15;
    this.emaLightMs = this.emaLightMs === 0 ? lightMs : this.emaLightMs * 0.85 + lightMs * 0.15;
    this.frameCounter++;
    if (this.frameCounter % 10 === 0) {
      const total = this.emaPhysMs + this.emaLightMs;
      this.perfEl.textContent = `物理 ${this.emaPhysMs.toFixed(2)}ms · 光照 ${this.emaLightMs.toFixed(2)}ms · 总 ${total.toFixed(2)}ms`;
    }

    // 3. Draw background + deformed & lit sprite onto native sandbox canvas
    const bg =
      this.lightingParams.mode === 'preset' && this.lightingParams.timePreset === 'day'
        ? '#353152'
        : this.lightingParams.mode === 'preset' && this.lightingParams.timePreset === 'dusk'
          ? '#3d2848'
          : '#1b172c';
    this.ctx.fillStyle = bg;
    this.ctx.fillRect(0, 0, SANDBOX_W, SANDBOX_H);

    // Crisp 1px pixel floor line
    const floorLineY = bounds.floorY + src.height;
    this.ctx.fillStyle = '#544c8e';
    this.ctx.fillRect(0, floorLineY, SANDBOX_W, 1);

    this.offImageData.data.set(this.deformOut.rgba);
    this.offCtx.putImageData(this.offImageData, 0, 0);
    this.ctx.imageSmoothingEnabled = false;
    this.ctx.drawImage(
      this.offCanvas,
      Math.round(this.sim.bodyX - PAD_X),
      Math.round(this.sim.bodyY - PAD_Y),
    );

    // Draw tiny pixel light indicator when in mouse-light mode (cyan ring when backlit Z<0)
    if (this.lightingParams.enabled && this.lightingParams.mode === 'mouse') {
      const lx = Math.round(this.mouseSandboxX);
      const ly = Math.round(this.mouseSandboxY);
      const backlit = this.lightingParams.lightZ < 0;
      this.ctx.fillStyle = backlit ? '#76b2f8' : '#ffda60';
      this.ctx.fillRect(lx - 1, ly - 1, 3, 3);
      this.ctx.fillStyle = '#fdfaff';
      this.ctx.fillRect(lx, ly, 1, 1);
      this.ctx.fillStyle = backlit ? '#9ae8ff' : '#f6d87a';
      this.ctx.fillRect(lx - 3, ly, 1, 1);
      this.ctx.fillRect(lx + 3, ly, 1, 1);
      this.ctx.fillRect(lx, ly - 3, 1, 1);
      this.ctx.fillRect(lx, ly + 3, 1, 1);
    }
  }

  private makeButton(label: string, onClick: () => void): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'px-btn px-spike-btn';
    btn.textContent = label;
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      onClick();
    });
    return btn;
  }

  private makeToggle(
    label: string,
    initial: boolean,
    onChange: (next: boolean) => void,
  ): HTMLButtonElement {
    let val = initial;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `px-btn px-spike-btn px-spike-chip${val ? ' px-spike-chip--on' : ''}`;
    btn.textContent = label;
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      val = !val;
      btn.classList.toggle('px-spike-chip--on', val);
      onChange(val);
    });
    return btn;
  }

  private makeSlider(
    label: string,
    min: number,
    max: number,
    step: number,
    initial: number,
    onChange: (val: number) => void,
    fmt: (val: number) => string,
  ): HTMLDivElement {
    const row = document.createElement('div');
    row.className = 'px-spike-slider-row';

    const nameEl = document.createElement('span');
    nameEl.className = 'px-spike-slider-label';
    nameEl.textContent = label;

    const input = document.createElement('input');
    input.type = 'range';
    input.className = 'px-spike-range';
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.value = String(initial);

    const valEl = document.createElement('span');
    valEl.className = 'px-spike-slider-val';
    valEl.textContent = fmt(initial);

    input.addEventListener('input', () => {
      const v = Number(input.value);
      valEl.textContent = fmt(v);
      onChange(v);
    });

    row.append(nameEl, input, valEl);
    return row;
  }
}
