import {
  FrameHistory,
  applyStroke,
  clearResidueFromDiff,
  computeBaseline,
  computeOnionSkinOffset,
  createPixelBuffer,
  extractPalette,
  fillMissingFromDiff,
  getPixel,
  hexToRgba,
  pickColor,
  regionErase,
  regionRestore,
  rgbaToHex,
} from './editor-core.js';

const MIN_ZOOM = 2;
const MAX_ZOOM = 32;

const TOOL_LABELS = {
  restore: '恢复 (R)',
  erase: '擦除 (E)',
  brush: '画笔 (B)',
  eyedropper: '吸管 (I)',
  'region-restore': '区域恢复 (Shift+R)',
  'region-erase': '区域擦除 (Shift+E)',
  pan: '平移 (H)',
};

const WHO_LABELS = {
  big: '大氖猫 (big)',
  mini: '小氖猫 (mini)',
};

const els = {
  currentFramePath: document.getElementById('currentFramePath'),
  dirtyBadge: document.getElementById('dirtyBadge'),
  btnUndo: document.getElementById('btnUndo'),
  btnRedo: document.getElementById('btnRedo'),
  btnSave: document.getElementById('btnSave'),
  btnCheck: document.getElementById('btnCheck'),
  btnGrid: document.getElementById('btnGrid'),
  btnZoomOut: document.getElementById('btnZoomOut'),
  btnZoomIn: document.getElementById('btnZoomIn'),
  btnFitView: document.getElementById('btnFitView'),
  zoomLabel: document.getElementById('zoomLabel'),
  btnTheme: document.getElementById('btnTheme'),
  btnFillMissing: document.getElementById('btnFillMissing'),
  btnClearResidue: document.getElementById('btnClearResidue'),
  btnFillAllFrames: document.getElementById('btnFillAllFrames'),
  frameContextMenu: document.getElementById('frameContextMenu'),
  ctxFillCurrent: document.getElementById('ctxFillCurrent'),
  ctxClearCurrent: document.getElementById('ctxClearCurrent'),
  ctxFillAll: document.getElementById('ctxFillAll'),
  colorPicker: document.getElementById('colorPicker'),
  colorHexLabel: document.getElementById('colorHexLabel'),
  toleranceSlider: document.getElementById('toleranceSlider'),
  toleranceValue: document.getElementById('toleranceValue'),
  frameCountLabel: document.getElementById('frameCountLabel'),
  frameList: document.getElementById('frameList'),
  canvasStage: document.getElementById('canvasStage'),
  stageCanvas: document.getElementById('stageCanvas'),
  stageOverlay: document.getElementById('stageOverlay'),
  stageOverlayText: document.getElementById('stageOverlayText'),
  unsavedPrompt: document.getElementById('unsavedPrompt'),
  unsavedPromptDesc: document.getElementById('unsavedPromptDesc'),
  btnPromptSaveSwitch: document.getElementById('btnPromptSaveSwitch'),
  btnPromptKeepSwitch: document.getElementById('btnPromptKeepSwitch'),
  btnPromptDiscardSwitch: document.getElementById('btnPromptDiscardSwitch'),
  btnPromptCancel: document.getElementById('btnPromptCancel'),
  layerRefVisible: document.getElementById('layerRefVisible'),
  layerRefOpacity: document.getElementById('layerRefOpacity'),
  layerRefOpacityVal: document.getElementById('layerRefOpacityVal'),
  layerSpriteVisible: document.getElementById('layerSpriteVisible'),
  layerSpriteOpacity: document.getElementById('layerSpriteOpacity'),
  layerSpriteOpacityVal: document.getElementById('layerSpriteOpacityVal'),
  layerDiffVisible: document.getElementById('layerDiffVisible'),
  layerDiffOpacity: document.getElementById('layerDiffOpacity'),
  layerDiffOpacityVal: document.getElementById('layerDiffOpacityVal'),
  layerOnionVisible: document.getElementById('layerOnionVisible'),
  layerOnionOpacity: document.getElementById('layerOnionOpacity'),
  layerOnionOpacityVal: document.getElementById('layerOnionOpacityVal'),
  onionOffsetLabel: document.getElementById('onionOffsetLabel'),
  paletteCount: document.getElementById('paletteCount'),
  paletteGrid: document.getElementById('paletteGrid'),
  preview1xLight: document.getElementById('preview1xLight'),
  preview1xDark: document.getElementById('preview1xDark'),
  preview2xLight: document.getElementById('preview2xLight'),
  preview2xDark: document.getElementById('preview2xDark'),
  animFrameInfo: document.getElementById('animFrameInfo'),
  btnAnimToggle: document.getElementById('btnAnimToggle'),
  animPreviewBox: document.getElementById('animPreviewBox'),
  animCanvas: document.getElementById('animCanvas'),
  checkStatusBadge: document.getElementById('checkStatusBadge'),
  checkMetrics: document.getElementById('checkMetrics'),
  checkOutput: document.getElementById('checkOutput'),
  statusCoord: document.getElementById('statusCoord'),
  statusSpriteSwatch: document.getElementById('statusSpriteSwatch'),
  statusSpriteColor: document.getElementById('statusSpriteColor'),
  statusRefSwatch: document.getElementById('statusRefSwatch'),
  statusRefColor: document.getElementById('statusRefColor'),
  statusSize: document.getElementById('statusSize'),
  statusTool: document.getElementById('statusTool'),
  statusMessage: document.getElementById('statusMessage'),
};

const state = {
  manifest: null,
  frames: [],
  activeIndex: -1,
  frameCache: new Map(), // index -> FrameRuntimeState
  idleCache: new Map(), // who -> { canvas, width, height, baseline, spritePath }
  thumbCanvases: new Map(), // index -> HTMLCanvasElement
  frameItems: new Map(), // index -> HTMLButtonElement
  animRawCanvases: new Map(), // spritePath -> HTMLCanvasElement

  tool: 'restore',
  brushSize: 1,
  tolerance: 24,
  currentColor: '#2a2238',
  currentRgba: [42, 34, 56, 255],

  zoom: 8,
  panX: 40,
  panY: 40,
  showGrid: true,
  canvasBg: 'checker',

  layers: {
    ref: { visible: true, opacity: 0.3 },
    sprite: { visible: true, opacity: 1.0 },
    diff: { visible: true, opacity: 0.75 },
    onion: { visible: false, opacity: 0.4 },
  },

  hoverPixel: null, // { x, y } | null
  isDrawing: false,
  strokeChanged: false,
  lastStrokePixel: null,
  isPanning: false,
  panStartClient: null,
  panStartOffset: null,
  spaceDown: false,
  altDown: false,

  pendingSwitchIndex: null,
  isSaving: false,
  isBatchRunning: false,

  animPlaying: true,
  animScale: 2,
  animBg: 'checker',
  animGroupKey: '',
  animGroupIndices: [],
  animStep: 0,
  animTimer: null,
};

const stageCtx = els.stageCanvas.getContext('2d', { alpha: true });

/* ==================== 工具函数 ==================== */

function setToast(msg) {
  els.statusMessage.textContent = msg;
}

function showOverlay(msg) {
  els.stageOverlayText.textContent = msg;
  els.stageOverlay.classList.remove('hidden');
}

function hideOverlay() {
  els.stageOverlay.classList.add('hidden');
}

function makeOffscreenCanvas(width, height) {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  return c;
}

function bufferToCanvas(buf, existingCanvas = null) {
  const canvas = existingCanvas || makeOffscreenCanvas(buf.width, buf.height);
  if (canvas.width !== buf.width || canvas.height !== buf.height) {
    canvas.width = buf.width;
    canvas.height = buf.height;
  }
  const ctx = canvas.getContext('2d');
  const imgData = new ImageData(new Uint8ClampedArray(buf.data), buf.width, buf.height);
  ctx.putImageData(imgData, 0, 0);
  return canvas;
}

async function fetchImageBuffer(relPath, { optional = false } = {}) {
  if (!relPath) return null;
  const url = `/api/file?path=${encodeURIComponent(relPath)}&t=${Date.now()}`;
  const resp = await fetch(url, { cache: 'no-store' });
  if (!resp.ok) {
    if (optional && resp.status === 404) return null;
    const text = await resp.text().catch(() => resp.statusText);
    throw new Error(`加载图片失败 (${relPath}): ${resp.status} ${text}`);
  }
  const blob = await resp.blob();
  const bitmap = await createImageBitmap(blob);
  const canvas = makeOffscreenCanvas(bitmap.width, bitmap.height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close?.();
  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const buffer = createPixelBuffer(canvas.width, canvas.height, imgData.data);
  return { buffer, canvas };
}

function canvasToPngBlob(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) reject(new Error('PNG 编码失败'));
      else resolve(blob);
    }, 'image/png');
  });
}

function getActiveRuntime() {
  if (state.activeIndex < 0) return null;
  return state.frameCache.get(state.activeIndex) || null;
}

function getActiveFrameMeta() {
  if (state.activeIndex < 0) return null;
  return state.frames[state.activeIndex] || null;
}

/* ==================== 主题切换 ==================== */

function applyTheme(theme) {
  const resolved = theme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', resolved);
  els.btnTheme.textContent = resolved === 'dark' ? '浅色主题' : '深色主题';
  try {
    localStorage.setItem('agy-pixel-editor-theme', resolved);
  } catch {
    // ignore
  }
  renderStage();
}

function initTheme() {
  let saved = null;
  try {
    saved = localStorage.getItem('agy-pixel-editor-theme');
  } catch {
    // ignore
  }
  if (saved === 'light' || saved === 'dark') {
    applyTheme(saved);
  } else if (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches) {
    applyTheme('light');
  } else {
    applyTheme('dark');
  }
}

/* ==================== 帧列表与缩略图 ==================== */

function renderFrameList() {
  els.frameList.innerHTML = '';
  state.thumbCanvases.clear();
  state.frameItems.clear();

  const grouped = new Map(); // who -> Map(anim -> [{ frame, index }])
  state.frames.forEach((frame, index) => {
    const who = frame.who || 'other';
    const anim = frame.anim || 'default';
    if (!grouped.has(who)) grouped.set(who, new Map());
    const animMap = grouped.get(who);
    if (!animMap.has(anim)) animMap.set(anim, []);
    animMap.get(anim).push({ frame, index });
  });

  for (const [who, animMap] of grouped.entries()) {
    const groupEl = document.createElement('div');
    groupEl.className = 'frame-group';

    const whoHeader = document.createElement('div');
    whoHeader.className = 'frame-group-who';
    whoHeader.textContent = WHO_LABELS[who] || who;
    groupEl.appendChild(whoHeader);

    for (const [anim, list] of animMap.entries()) {
      const animHeader = document.createElement('div');
      animHeader.className = 'frame-group-anim';
      animHeader.textContent = `${anim}（${list.length} 帧）`;
      groupEl.appendChild(animHeader);

      for (const { frame, index } of list) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'frame-item';
        btn.dataset.index = String(index);
        btn.setAttribute('role', 'option');
        btn.title = `${frame.sprite}（${frame.ms ?? '—'}ms，基线 ${frame.baseline ?? '—'}）`;

        const thumbWrap = document.createElement('div');
        thumbWrap.className = 'frame-thumb-wrap';
        const thumbCanvas = document.createElement('canvas');
        thumbCanvas.className = 'frame-thumb';
        thumbCanvas.width = 32;
        thumbCanvas.height = 32;
        thumbWrap.appendChild(thumbCanvas);

        const meta = document.createElement('div');
        meta.className = 'frame-meta';

        const titleRow = document.createElement('div');
        titleRow.className = 'frame-title-row';

        const label = document.createElement('span');
        label.className = 'frame-label';
        label.textContent = `${anim}-${frame.n ?? index}`;

        const dirtyTag = document.createElement('span');
        dirtyTag.className = 'frame-dirty-tag hidden';
        dirtyTag.textContent = '未保存';

        titleRow.appendChild(label);
        titleRow.appendChild(dirtyTag);

        const sub = document.createElement('span');
        sub.className = 'frame-sub mono';
        sub.textContent = `${frame.ms ?? 0}ms · y=${frame.baseline ?? '—'}`;

        meta.appendChild(titleRow);
        meta.appendChild(sub);

        btn.appendChild(thumbWrap);
        btn.appendChild(meta);
        btn.addEventListener('click', () => requestSwitchFrame(index));

        groupEl.appendChild(btn);
        state.thumbCanvases.set(index, thumbCanvas);
        state.frameItems.set(index, btn);
      }
    }
    els.frameList.appendChild(groupEl);
  }

  updateFrameListCount();
  loadAllThumbnails();
}

function drawThumbnail(index, sourceCanvas) {
  const thumb = state.thumbCanvases.get(index);
  if (!thumb || !sourceCanvas) return;
  const maxDim = 32;
  const scale = Math.min(maxDim / sourceCanvas.width, maxDim / sourceCanvas.height, 1);
  const drawW = Math.max(1, Math.round(sourceCanvas.width * scale));
  const drawH = Math.max(1, Math.round(sourceCanvas.height * scale));
  thumb.width = drawW;
  thumb.height = drawH;
  const ctx = thumb.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, drawW, drawH);
  ctx.drawImage(sourceCanvas, 0, 0, drawW, drawH);
}

async function loadAllThumbnails() {
  for (let i = 0; i < state.frames.length; i++) {
    const frame = state.frames[i];
    try {
      const rt = state.frameCache.get(i);
      if (rt) {
        drawThumbnail(i, rt.spriteCanvas);
        continue;
      }
      const loaded = await fetchImageBuffer(frame.sprite, { optional: true });
      if (loaded) {
        state.animRawCanvases.set(frame.sprite, loaded.canvas);
        drawThumbnail(i, loaded.canvas);
      }
    } catch {
      // ignore individual thumbnail failure
    }
  }
}

function updateFrameListCount() {
  let dirtyCount = 0;
  for (const rt of state.frameCache.values()) {
    if (rt.history.isDirty()) dirtyCount++;
  }
  els.frameCountLabel.textContent =
    dirtyCount > 0 ? `${state.frames.length} 帧 · ${dirtyCount} 未保存` : `${state.frames.length} 帧`;
}

function updateFrameItemState(index) {
  const btn = state.frameItems.get(index);
  if (!btn) return;
  const rt = state.frameCache.get(index);
  const dirty = Boolean(rt && rt.history.isDirty());
  btn.classList.toggle('active', index === state.activeIndex);
  const tag = btn.querySelector('.frame-dirty-tag');
  if (tag) tag.classList.toggle('hidden', !dirty);
  updateFrameListCount();
}

/* ==================== 帧加载与洋葱皮 ==================== */

async function ensureIdleOnionSkin(who) {
  if (!who || !state.manifest?.idle?.[who]) return null;
  const idlePath = state.manifest.idle[who];

  // 若 idle-0 就在 manifest.frames 中且已被打开编辑，直接使用其实时画布
  const idleFrameIdx = state.frames.findIndex((f) => f.sprite === idlePath);
  if (idleFrameIdx >= 0 && state.frameCache.has(idleFrameIdx)) {
    const rt = state.frameCache.get(idleFrameIdx);
    const meta = state.frames[idleFrameIdx];
    const baseline =
      typeof meta.baseline === 'number' ? meta.baseline : computeBaseline(rt.sprite);
    return {
      canvas: rt.spriteCanvas,
      width: rt.sprite.width,
      height: rt.sprite.height,
      baseline,
      spritePath: idlePath,
    };
  }

  if (state.idleCache.has(who)) {
    return state.idleCache.get(who);
  }

  const loaded = await fetchImageBuffer(idlePath, { optional: true });
  if (!loaded) return null;
  const meta = idleFrameIdx >= 0 ? state.frames[idleFrameIdx] : null;
  const baseline =
    meta && typeof meta.baseline === 'number' ? meta.baseline : computeBaseline(loaded.buffer);
  const entry = {
    canvas: loaded.canvas,
    width: loaded.buffer.width,
    height: loaded.buffer.height,
    baseline,
    spritePath: idlePath,
  };
  state.idleCache.set(who, entry);
  return entry;
}

async function loadFrameRuntime(index) {
  if (state.frameCache.has(index)) {
    return state.frameCache.get(index);
  }
  const meta = state.frames[index];
  const [spriteLoaded, refLoaded, diffLoaded] = await Promise.all([
    fetchImageBuffer(meta.sprite),
    fetchImageBuffer(meta.ref, { optional: true }),
    fetchImageBuffer(meta.diff, { optional: true }),
  ]);

  const rt = {
    meta,
    sprite: spriteLoaded.buffer,
    spriteCanvas: spriteLoaded.canvas,
    ref: refLoaded ? refLoaded.buffer : null,
    refCanvas: refLoaded ? refLoaded.canvas : null,
    diff: diffLoaded ? diffLoaded.buffer : null,
    diffCanvas: diffLoaded ? diffLoaded.canvas : null,
    history: new FrameHistory(spriteLoaded.buffer.data, 100),
    lastCheck: null,
  };
  state.frameCache.set(index, rt);
  state.animRawCanvases.set(meta.sprite, rt.spriteCanvas);
  drawThumbnail(index, rt.spriteCanvas);
  return rt;
}

function openUnsavedPrompt(targetIndex) {
  const meta = getActiveFrameMeta();
  state.pendingSwitchIndex = targetIndex;
  els.unsavedPromptDesc.textContent = `当前帧「${meta?.sprite || ''}」有未保存的像素修改，切换前要如何处理？`;
  els.unsavedPrompt.classList.remove('hidden');
}

function closeUnsavedPrompt() {
  state.pendingSwitchIndex = null;
  els.unsavedPrompt.classList.add('hidden');
}

function requestSwitchFrame(targetIndex) {
  if (targetIndex < 0 || targetIndex >= state.frames.length) return;
  if (targetIndex === state.activeIndex) return;
  const cur = getActiveRuntime();
  if (cur && cur.history.isDirty()) {
    openUnsavedPrompt(targetIndex);
    return;
  }
  switchToFrame(targetIndex);
}

async function switchToFrame(index, { fit = false } = {}) {
  const prevIndex = state.activeIndex;
  showOverlay(`正在加载 ${state.frames[index].sprite}…`);
  try {
    const rt = await loadFrameRuntime(index);
    const prevSize =
      prevIndex >= 0 && state.frameCache.has(prevIndex)
        ? `${state.frameCache.get(prevIndex).sprite.width}x${state.frameCache.get(prevIndex).sprite.height}`
        : null;
    const nextSize = `${rt.sprite.width}x${rt.sprite.height}`;

    state.activeIndex = index;
    await ensureIdleOnionSkin(rt.meta.who);

    if (prevIndex >= 0) updateFrameItemState(prevIndex);
    updateFrameItemState(index);

    const activeBtn = state.frameItems.get(index);
    activeBtn?.scrollIntoView({ block: 'nearest' });

    if (fit || prevIndex < 0 || prevSize !== nextSize) {
      fitCanvasToStage();
    }

    syncHeaderAndToolbar();
    refreshPalette();
    renderPreviews();
    setupAnimGroup(rt.meta);
    renderCheckPanel(rt.lastCheck);
    updateOnionOffsetLabel();
    renderStage();

    setToast(`已切换到 ${rt.meta.sprite}`);
  } catch (err) {
    setToast(`加载失败：${err.message}`);
    showOverlay(`加载帧失败：\n${err.message}`);
    return;
  }
  hideOverlay();
}

/* ==================== 视角、网格与主画布渲染 ==================== */

function resizeStageCanvas() {
  const rect = els.canvasStage.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(1, Math.floor(rect.width));
  const h = Math.max(1, Math.floor(rect.height));
  if (els.stageCanvas.width !== Math.floor(w * dpr) || els.stageCanvas.height !== Math.floor(h * dpr)) {
    els.stageCanvas.width = Math.floor(w * dpr);
    els.stageCanvas.height = Math.floor(h * dpr);
  }
}

function fitCanvasToStage() {
  const rt = getActiveRuntime();
  if (!rt) return;
  const rect = els.canvasStage.getBoundingClientRect();
  const margin = 48;
  const availW = Math.max(80, rect.width - margin);
  const availH = Math.max(80, rect.height - margin);
  const ideal = Math.floor(Math.min(availW / rt.sprite.width, availH / rt.sprite.height));
  state.zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, ideal || 4));
  state.panX = Math.round((rect.width - rt.sprite.width * state.zoom) / 2);
  state.panY = Math.round((rect.height - rt.sprite.height * state.zoom) / 2);
  els.zoomLabel.textContent = `${state.zoom}×`;
  renderStage();
}

function setZoom(nextZoom, anchorClient = null) {
  const clamped = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(nextZoom)));
  if (clamped === state.zoom) return;

  const rect = els.canvasStage.getBoundingClientRect();
  const ax = anchorClient ? anchorClient.x - rect.left : rect.width / 2;
  const ay = anchorClient ? anchorClient.y - rect.top : rect.height / 2;
  const imgX = (ax - state.panX) / state.zoom;
  const imgY = (ay - state.panY) / state.zoom;

  state.zoom = clamped;
  state.panX = Math.round(ax - imgX * state.zoom);
  state.panY = Math.round(ay - imgY * state.zoom);
  els.zoomLabel.textContent = `${state.zoom}×`;
  renderStage();
}

function clientToPixel(clientX, clientY) {
  const rt = getActiveRuntime();
  if (!rt) return null;
  const rect = els.stageCanvas.getBoundingClientRect();
  const sx = clientX - rect.left;
  const sy = clientY - rect.top;
  const px = Math.floor((sx - state.panX) / state.zoom);
  const py = Math.floor((sy - state.panY) / state.zoom);
  if (px < 0 || py < 0 || px >= rt.sprite.width || py >= rt.sprite.height) {
    return null;
  }
  return { x: px, y: py };
}

function getOnionSkinInfo() {
  const rt = getActiveRuntime();
  if (!rt) return null;
  const who = rt.meta.who;
  const idlePath = state.manifest?.idle?.[who];
  if (!idlePath) return null;

  let idleEntry = null;
  const idleIdx = state.frames.findIndex((f) => f.sprite === idlePath);
  if (idleIdx >= 0 && state.frameCache.has(idleIdx)) {
    const irt = state.frameCache.get(idleIdx);
    const imeta = state.frames[idleIdx];
    idleEntry = {
      canvas: irt.spriteCanvas,
      width: irt.sprite.width,
      height: irt.sprite.height,
      baseline:
        typeof imeta.baseline === 'number' ? imeta.baseline : computeBaseline(irt.sprite),
    };
  } else if (state.idleCache.has(who)) {
    idleEntry = state.idleCache.get(who);
  }
  if (!idleEntry) return null;

  const curBaseline =
    typeof rt.meta.baseline === 'number' ? rt.meta.baseline : computeBaseline(rt.sprite);
  const offset = computeOnionSkinOffset(
    rt.sprite.width,
    rt.sprite.height,
    curBaseline,
    idleEntry.width,
    idleEntry.height,
    idleEntry.baseline
  );
  return { ...idleEntry, ...offset, curBaseline };
}

function updateOnionOffsetLabel() {
  const info = getOnionSkinInfo();
  if (!info) {
    els.onionOffsetLabel.textContent = '';
    return;
  }
  const sign = info.dy >= 0 ? '+' : '';
  els.onionOffsetLabel.textContent = `基线 y=${info.curBaseline} (Δy=${sign}${info.dy})`;
}

function drawCheckerboard(ctx, x, y, w, h, cellSize) {
  const style = getComputedStyle(document.documentElement);
  const colorA = style.getPropertyValue('--checker-a').trim() || '#2c303a';
  const colorB = style.getPropertyValue('--checker-b').trim() || '#3a3f4d';
  ctx.fillStyle = colorB;
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = colorA;
  const cols = Math.ceil(w / cellSize);
  const rows = Math.ceil(h / cellSize);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if ((r + c) % 2 === 0) {
        const cx = x + c * cellSize;
        const cy = y + r * cellSize;
        ctx.fillRect(cx, cy, Math.min(cellSize, x + w - cx), Math.min(cellSize, y + h - cy));
      }
    }
  }
}

function renderStage() {
  resizeStageCanvas();
  const dpr = window.devicePixelRatio || 1;
  const cssW = els.stageCanvas.width / dpr;
  const cssH = els.stageCanvas.height / dpr;

  stageCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  stageCtx.clearRect(0, 0, cssW, cssH);

  const rt = getActiveRuntime();
  if (!rt) return;

  const z = state.zoom;
  const ox = state.panX;
  const oy = state.panY;
  const drawW = rt.sprite.width * z;
  const drawH = rt.sprite.height * z;

  // 1. 画布背景
  if (state.canvasBg === 'checker') {
    const cell = Math.max(6, Math.min(16, z));
    drawCheckerboard(stageCtx, ox, oy, drawW, drawH, cell);
  } else if (state.canvasBg === 'dark') {
    stageCtx.fillStyle = '#171920';
    stageCtx.fillRect(ox, oy, drawW, drawH);
  } else {
    stageCtx.fillStyle = '#f4f6fa';
    stageCtx.fillRect(ox, oy, drawW, drawH);
  }

  stageCtx.imageSmoothingEnabled = false;

  // 2. 参考图 ref（默认 30% 垫在下面）
  if (state.layers.ref.visible && rt.refCanvas && state.layers.ref.opacity > 0) {
    stageCtx.save();
    stageCtx.globalAlpha = state.layers.ref.opacity;
    stageCtx.drawImage(rt.refCanvas, ox, oy, drawW, drawH);
    stageCtx.restore();
  }

  // 3. 精灵 sprite
  if (state.layers.sprite.visible && state.layers.sprite.opacity > 0) {
    stageCtx.save();
    stageCtx.globalAlpha = state.layers.sprite.opacity;
    stageCtx.drawImage(rt.spriteCanvas, ox, oy, drawW, drawH);
    stageCtx.restore();
  }

  // 4. 差异提示 diff
  if (state.layers.diff.visible && rt.diffCanvas && state.layers.diff.opacity > 0) {
    stageCtx.save();
    stageCtx.globalAlpha = state.layers.diff.opacity;
    stageCtx.drawImage(rt.diffCanvas, ox, oy, drawW, drawH);
    stageCtx.restore();
  }

  // 5. 洋葱皮（同 who 的 idle-0 按脚底基线对齐叠在上面）
  if (state.layers.onion.visible && state.layers.onion.opacity > 0) {
    const onion = getOnionSkinInfo();
    if (onion) {
      stageCtx.save();
      stageCtx.globalAlpha = state.layers.onion.opacity;
      stageCtx.drawImage(
        onion.canvas,
        ox + onion.dx * z,
        oy + onion.dy * z,
        onion.width * z,
        onion.height * z
      );
      stageCtx.restore();

      // 脚底基线参考线
      if (onion.curBaseline >= 0) {
        const lineY = oy + (onion.curBaseline + 1) * z + 0.5;
        stageCtx.save();
        stageCtx.strokeStyle = 'rgba(155, 123, 255, 0.85)';
        stageCtx.lineWidth = 1;
        stageCtx.setLineDash([5, 4]);
        stageCtx.beginPath();
        stageCtx.moveTo(ox, lineY);
        stageCtx.lineTo(ox + drawW, lineY);
        stageCtx.stroke();
        stageCtx.restore();
      }
    }
  }

  // 6. 像素网格线
  if (state.showGrid && z >= 3) {
    stageCtx.save();
    stageCtx.strokeStyle =
      state.canvasBg === 'light' ? 'rgba(0, 0, 0, 0.14)' : 'rgba(255, 255, 255, 0.14)';
    stageCtx.lineWidth = 1;
    stageCtx.beginPath();
    for (let x = 1; x < rt.sprite.width; x++) {
      const gx = ox + x * z + 0.5;
      stageCtx.moveTo(gx, oy);
      stageCtx.lineTo(gx, oy + drawH);
    }
    for (let y = 1; y < rt.sprite.height; y++) {
      const gy = oy + y * z + 0.5;
      stageCtx.moveTo(ox, gy);
      stageCtx.lineTo(ox + drawW, gy);
    }
    stageCtx.stroke();
    stageCtx.restore();
  }

  // 画布外框
  stageCtx.save();
  stageCtx.strokeStyle = 'rgba(155, 123, 255, 0.55)';
  stageCtx.lineWidth = 1;
  stageCtx.strokeRect(ox - 0.5, oy - 0.5, drawW + 1, drawH + 1);
  stageCtx.restore();

  // 7. 鼠标悬停像素高亮框
  if (state.hoverPixel && !state.isPanning && state.tool !== 'pan') {
    const usesBrush =
      !state.altDown &&
      (state.tool === 'restore' || state.tool === 'erase' || state.tool === 'brush');
    const size = usesBrush ? state.brushSize : 1;
    const halfBefore = Math.floor((size - 1) / 2);
    const hx = ox + (state.hoverPixel.x - halfBefore) * z;
    const hy = oy + (state.hoverPixel.y - halfBefore) * z;
    const hw = size * z;
    const hh = size * z;

    stageCtx.save();
    stageCtx.strokeStyle = 'rgba(0, 0, 0, 0.85)';
    stageCtx.lineWidth = 2;
    stageCtx.strokeRect(hx + 0.5, hy + 0.5, hw - 1, hh - 1);
    stageCtx.strokeStyle = '#ffffff';
    stageCtx.lineWidth = 1;
    stageCtx.strokeRect(hx + 1.5, hy + 1.5, Math.max(1, hw - 3), Math.max(1, hh - 3));
    stageCtx.restore();
  }
}

/* ==================== 预览、调色板与动画循环 ==================== */

function renderPreviews() {
  const rt = getActiveRuntime();
  if (!rt) return;
  const w = rt.sprite.width;
  const h = rt.sprite.height;

  const drawScaled = (canvas, scale) => {
    canvas.width = w * scale;
    canvas.height = h * scale;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(rt.spriteCanvas, 0, 0, canvas.width, canvas.height);
  };

  drawScaled(els.preview1xLight, 1);
  drawScaled(els.preview1xDark, 1);
  drawScaled(els.preview2xLight, 2);
  drawScaled(els.preview2xDark, 2);
}

function refreshPalette() {
  const rt = getActiveRuntime();
  if (!rt) return;
  const palette = extractPalette(rt.sprite);
  els.paletteCount.textContent = `${palette.length} / 48 色`;
  els.paletteCount.classList.toggle('palette-warn', palette.length > 48);

  els.paletteGrid.innerHTML = '';
  for (const entry of palette) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'palette-swatch';
    if (entry.hex.toLowerCase() === state.currentColor.toLowerCase()) {
      btn.classList.add('active');
    }
    btn.style.backgroundColor = entry.hex;
    btn.title = `${entry.hex}（${entry.count} 像素）· 点击设为当前画笔颜色`;
    btn.addEventListener('click', () => {
      setCurrentColor(entry.hex);
      setToast(`已选择颜色 ${entry.hex}`);
    });
    els.paletteGrid.appendChild(btn);
  }
}

function setCurrentColor(hex) {
  state.currentColor = hex.toLowerCase();
  state.currentRgba = hexToRgba(state.currentColor);
  els.colorPicker.value = state.currentColor;
  els.colorHexLabel.textContent = state.currentColor;
  for (const sw of els.paletteGrid.querySelectorAll('.palette-swatch')) {
    const titleHex = (sw.title || '').slice(0, 7).toLowerCase();
    sw.classList.toggle('active', titleHex === state.currentColor);
  }
}

function stopAnimLoop() {
  if (state.animTimer) {
    clearTimeout(state.animTimer);
    state.animTimer = null;
  }
}

function getCanvasForFrameIndex(index) {
  if (state.frameCache.has(index)) {
    return state.frameCache.get(index).spriteCanvas;
  }
  const meta = state.frames[index];
  if (!meta) return null;
  return state.animRawCanvases.get(meta.sprite) || null;
}

async function preloadAnimGroupSprites(indices) {
  for (const idx of indices) {
    const meta = state.frames[idx];
    if (!meta) continue;
    if (state.frameCache.has(idx) || state.animRawCanvases.has(meta.sprite)) continue;
    try {
      const loaded = await fetchImageBuffer(meta.sprite, { optional: true });
      if (loaded) {
        state.animRawCanvases.set(meta.sprite, loaded.canvas);
      }
    } catch {
      // ignore
    }
  }
}

function renderAnimFrame() {
  if (state.animGroupIndices.length === 0) {
    els.animFrameInfo.textContent = '—';
    return;
  }
  const idx = state.animGroupIndices[state.animStep % state.animGroupIndices.length];
  const meta = state.frames[idx];
  const src = getCanvasForFrameIndex(idx);
  const scale = state.animScale;

  if (src) {
    els.animCanvas.width = src.width * scale;
    els.animCanvas.height = src.height * scale;
    const ctx = els.animCanvas.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, els.animCanvas.width, els.animCanvas.height);
    ctx.drawImage(src, 0, 0, els.animCanvas.width, els.animCanvas.height);
  }
  els.animFrameInfo.textContent = `${meta.anim} #${(state.animStep % state.animGroupIndices.length) + 1}/${state.animGroupIndices.length} · ${meta.ms ?? 200}ms`;
}

function scheduleNextAnimTick() {
  stopAnimLoop();
  if (!state.animPlaying || state.animGroupIndices.length === 0) return;
  const idx = state.animGroupIndices[state.animStep % state.animGroupIndices.length];
  const meta = state.frames[idx];
  const delay = Math.max(40, Number(meta?.ms) || 200);
  state.animTimer = setTimeout(() => {
    state.animStep = (state.animStep + 1) % state.animGroupIndices.length;
    renderAnimFrame();
    scheduleNextAnimTick();
  }, delay);
}

function setupAnimGroup(meta) {
  const key = `${meta.who}::${meta.anim}`;
  if (key === state.animGroupKey && state.animGroupIndices.length > 0) {
    renderAnimFrame();
    return;
  }
  state.animGroupKey = key;
  state.animGroupIndices = state.frames
    .map((f, idx) => ({ f, idx }))
    .filter((item) => item.f.who === meta.who && item.f.anim === meta.anim)
    .sort((a, b) => (a.f.n ?? a.idx) - (b.f.n ?? b.idx))
    .map((item) => item.idx);
  state.animStep = 0;

  preloadAnimGroupSprites(state.animGroupIndices).then(() => {
    renderAnimFrame();
  });
  renderAnimFrame();
  scheduleNextAnimTick();
}

/* ==================== 状态同步、撤销重做、保存与质检 ==================== */

function syncSpriteCanvasFromBuffer(rt) {
  bufferToCanvas(rt.sprite, rt.spriteCanvas);
  drawThumbnail(state.activeIndex, rt.spriteCanvas);
  renderPreviews();
  renderAnimFrame();
  renderStage();
}

function syncHeaderAndToolbar() {
  const rt = getActiveRuntime();
  const meta = getActiveFrameMeta();
  if (!rt || !meta) {
    els.currentFramePath.textContent = '无可用帧';
    els.dirtyBadge.classList.add('hidden');
    els.btnUndo.disabled = true;
    els.btnRedo.disabled = true;
    els.btnSave.disabled = true;
    els.btnCheck.disabled = true;
    els.btnFillMissing.disabled = true;
    els.btnClearResidue.disabled = true;
    els.btnFillAllFrames.disabled = true;
    els.statusSize.textContent = '—';
    return;
  }

  const dirty = rt.history.isDirty();
  const busy = state.isSaving || state.isBatchRunning;
  els.currentFramePath.textContent = meta.sprite;
  els.dirtyBadge.classList.toggle('hidden', !dirty);
  els.btnUndo.disabled = busy || !rt.history.canUndo();
  els.btnRedo.disabled = busy || !rt.history.canRedo();
  els.btnSave.disabled = busy;
  els.btnCheck.disabled = busy;
  els.btnFillMissing.disabled = busy || !rt.diff || !rt.ref;
  els.btnClearResidue.disabled = busy || !rt.diff;
  els.btnFillAllFrames.disabled = busy || state.frames.length === 0;
  els.statusSize.textContent = `${rt.sprite.width}×${rt.sprite.height}`;
  updateFrameItemState(state.activeIndex);
}

function updateHoverStatus() {
  const rt = getActiveRuntime();
  const p = state.hoverPixel;
  if (!rt || !p) {
    els.statusCoord.textContent = '—';
    els.statusSpriteColor.textContent = '—';
    els.statusSpriteSwatch.style.background = 'transparent';
    els.statusRefColor.textContent = '—';
    els.statusRefSwatch.style.background = 'transparent';
    return;
  }

  els.statusCoord.textContent = `(${p.x}, ${p.y})`;

  const sp = getPixel(rt.sprite, p.x, p.y);
  if (sp && sp[3] > 0) {
    const hex = rgbaToHex(sp[0], sp[1], sp[2]);
    els.statusSpriteColor.textContent = `${hex} (a=${sp[3]})`;
    els.statusSpriteSwatch.style.background = hex;
  } else {
    els.statusSpriteColor.textContent = '透明';
    els.statusSpriteSwatch.style.background = 'transparent';
  }

  if (rt.ref) {
    const rp = getPixel(rt.ref, p.x, p.y);
    if (rp && rp[3] > 0) {
      const hex = rgbaToHex(rp[0], rp[1], rp[2]);
      els.statusRefColor.textContent = hex;
      els.statusRefSwatch.style.background = hex;
    } else {
      els.statusRefColor.textContent = '透明';
      els.statusRefSwatch.style.background = 'transparent';
    }
  } else {
    els.statusRefColor.textContent = '无参考图';
    els.statusRefSwatch.style.background = 'transparent';
  }
}

function setTool(tool) {
  if (!TOOL_LABELS[tool]) return;
  state.tool = tool;
  for (const btn of document.querySelectorAll('.tool-btn')) {
    btn.classList.toggle('active', btn.dataset.tool === tool);
  }
  els.statusTool.textContent = TOOL_LABELS[tool];
  updateCanvasCursor();
  renderStage();
}

function updateCanvasCursor() {
  els.stageCanvas.classList.remove('cursor-grab', 'cursor-grabbing', 'cursor-eyedropper');
  if (state.isPanning) {
    els.stageCanvas.classList.add('cursor-grabbing');
  } else if (state.spaceDown || state.tool === 'pan') {
    els.stageCanvas.classList.add('cursor-grab');
  } else if (state.altDown || state.tool === 'eyedropper') {
    els.stageCanvas.classList.add('cursor-eyedropper');
  }
}

function commitEdit(rt) {
  const pushed = rt.history.push(rt.sprite.data);
  if (pushed) {
    refreshPalette();
    syncHeaderAndToolbar();
  }
}

function doUndo() {
  const rt = getActiveRuntime();
  if (!rt) return;
  const prev = rt.history.undo();
  if (!prev) return;
  rt.sprite.data.set(prev);
  syncSpriteCanvasFromBuffer(rt);
  refreshPalette();
  syncHeaderAndToolbar();
  updateHoverStatus();
  setToast('已撤销');
}

function doRedo() {
  const rt = getActiveRuntime();
  if (!rt) return;
  const next = rt.history.redo();
  if (!next) return;
  rt.sprite.data.set(next);
  syncSpriteCanvasFromBuffer(rt);
  refreshPalette();
  syncHeaderAndToolbar();
  updateHoverStatus();
  setToast('已重做');
}

function doFillMissingCurrentFrame() {
  const rt = getActiveRuntime();
  if (!rt || state.isBatchRunning) return;
  if (!rt.diff || !rt.ref) {
    setToast('当前帧缺少差异提示 (diff) 或参考图 (ref)，无法一键补全');
    return;
  }
  const res = fillMissingFromDiff(rt.sprite, rt.ref, rt.diff);
  if (res.changed) {
    syncSpriteCanvasFromBuffer(rt);
    commitEdit(rt);
    updateHoverStatus();
  }
  setToast(`补全了 ${res.count} 个像素`);
}

function doClearResidueCurrentFrame() {
  const rt = getActiveRuntime();
  if (!rt || state.isBatchRunning) return;
  if (!rt.diff) {
    setToast('当前帧缺少差异提示 (diff)，无法一键清残留');
    return;
  }
  const res = clearResidueFromDiff(rt.sprite, rt.diff);
  if (res.changed) {
    syncSpriteCanvasFromBuffer(rt);
    commitEdit(rt);
    updateHoverStatus();
  }
  setToast(`清除了 ${res.count} 个像素`);
}

async function doFillMissingAllFrames() {
  if (state.isBatchRunning || state.frames.length === 0) return;
  state.isBatchRunning = true;
  syncHeaderAndToolbar();
  setToast('正在对全部帧执行一键补全…');

  let affectedFrames = 0;
  let totalPixels = 0;

  try {
    for (let i = 0; i < state.frames.length; i++) {
      const rt = await loadFrameRuntime(i);
      if (!rt.diff || !rt.ref) continue;
      const res = fillMissingFromDiff(rt.sprite, rt.ref, rt.diff);
      if (res.changed) {
        bufferToCanvas(rt.sprite, rt.spriteCanvas);
        drawThumbnail(i, rt.spriteCanvas);
        rt.history.push(rt.sprite.data);
        updateFrameItemState(i);
        affectedFrames += 1;
        totalPixels += res.count;
      }
    }

    const activeRt = getActiveRuntime();
    if (activeRt) {
      syncSpriteCanvasFromBuffer(activeRt);
      refreshPalette();
      updateHoverStatus();
    }
    setToast(`全部帧补全完成：${affectedFrames} 帧共补全了 ${totalPixels} 个像素（未自动保存）`);
  } catch (err) {
    setToast(`全部帧一键补全失败：${err.message}`);
  } finally {
    state.isBatchRunning = false;
    syncHeaderAndToolbar();
  }
}

function hideFrameContextMenu() {
  els.frameContextMenu.classList.add('hidden');
}

function showFrameContextMenu(clientX, clientY) {
  els.frameContextMenu.classList.remove('hidden');
  const rect = els.frameContextMenu.getBoundingClientRect();
  const x = Math.min(clientX, Math.max(4, window.innerWidth - rect.width - 8));
  const y = Math.min(clientY, Math.max(4, window.innerHeight - rect.height - 8));
  els.frameContextMenu.style.left = `${x}px`;
  els.frameContextMenu.style.top = `${y}px`;
}

function renderCheckPanel(result) {
  els.checkMetrics.innerHTML = '';
  if (!result) {
    els.checkStatusBadge.className = 'status-badge status-idle';
    els.checkStatusBadge.textContent = '未检查';
    els.checkOutput.textContent = '保存帧（Ctrl+S）后将自动运行 check.py 显示质检结果。';
    return;
  }

  if (!result.ok) {
    els.checkStatusBadge.className = 'status-badge status-error';
    els.checkStatusBadge.textContent = '执行错误';
    els.checkOutput.textContent = result.output || result.error || '质检失败';
    return;
  }

  els.checkStatusBadge.className = `status-badge ${result.passed ? 'status-pass' : 'status-fail'}`;
  els.checkStatusBadge.textContent = result.passed ? '通过' : '未通过';

  const p = result.parsed;
  if (p) {
    const addPill = (text, okState) => {
      const span = document.createElement('span');
      span.className = `metric-pill ${okState === true ? 'ok' : okState === false ? 'bad' : ''}`;
      span.textContent = text;
      els.checkMetrics.appendChild(span);
    };
    if (p.orphanPx !== null) {
      addPill(`孤立像素：${p.orphanPx}`, p.orphanPx === 0);
    }
    if (p.colorCount !== null) {
      const maxC = p.maxColors ?? 48;
      addPill(`颜色数：${p.colorCount}/${maxC}`, p.colorCount <= maxC);
    }
    if (p.nonBinaryAlphaPx !== null) {
      addPill(`半透明像素：${p.nonBinaryAlphaPx}`, p.nonBinaryAlphaPx === 0);
    }
    if (p.baseline !== null) {
      addPill(`基线：y=${p.baseline}`, null);
    }
  }

  els.checkOutput.textContent = result.output || '';
}

async function runCheckForCurrentFrame() {
  const rt = getActiveRuntime();
  if (!rt) return null;
  els.checkStatusBadge.className = 'status-badge status-idle';
  els.checkStatusBadge.textContent = '检查中…';
  try {
    const resp = await fetch('/api/check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: rt.meta.sprite }),
    });
    const data = await resp.json();
    rt.lastCheck = data;
    renderCheckPanel(data);
    return data;
  } catch (err) {
    const fallback = { ok: false, passed: false, error: err.message, output: `请求质检失败：${err.message}` };
    rt.lastCheck = fallback;
    renderCheckPanel(fallback);
    return fallback;
  }
}

async function saveCurrentFrame() {
  const rt = getActiveRuntime();
  if (!rt || state.isSaving) return false;
  state.isSaving = true;
  syncHeaderAndToolbar();
  setToast(`正在保存 ${rt.meta.sprite}…`);

  try {
    const blob = await canvasToPngBlob(rt.spriteCanvas);
    const resp = await fetch(`/api/save?path=${encodeURIComponent(rt.meta.sprite)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'image/png' },
      body: blob,
    });
    const data = await resp.json();
    if (!resp.ok || !data.ok) {
      throw new Error(data.error || `HTTP ${resp.status}`);
    }

    rt.history.markSaved();
    syncHeaderAndToolbar();
    const backupNote = data.backupPath ? `（旧文件已备份至 ${data.backupPath}）` : '';
    setToast(`已保存 ${rt.meta.sprite}${backupNote}`);

    // 自动运行 check.py 并滚动展示质检结果
    await runCheckForCurrentFrame();
    els.checkOutput.closest('.panel-section')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    return true;
  } catch (err) {
    setToast(`保存失败：${err.message}`);
    return false;
  } finally {
    state.isSaving = false;
    syncHeaderAndToolbar();
  }
}

/* ==================== 画布指针交互 ==================== */

function handleEyedropperAt(px, py) {
  const rt = getActiveRuntime();
  if (!rt) return;
  const picked = pickColor(rt.sprite, rt.ref, px, py, 'auto');
  if (!picked) {
    setToast(`坐标 (${px}, ${py}) 为透明像素，无法取色`);
    return;
  }
  setCurrentColor(picked.hex);
  const srcName = picked.source === 'sprite' ? '精灵' : '参考图';
  setToast(`已从${srcName}取色：${picked.hex}`);
}

function handlePointerDown(e) {
  if (state.pendingSwitchIndex !== null) return;
  const rt = getActiveRuntime();
  if (!rt) return;

  // 中键拖动、空格+左键拖动、或平移工具 -> 平移画布
  if (e.button === 1 || (e.button === 0 && (state.spaceDown || state.tool === 'pan'))) {
    e.preventDefault();
    state.isPanning = true;
    state.panStartClient = { x: e.clientX, y: e.clientY };
    state.panStartOffset = { x: state.panX, y: state.panY };
    els.stageCanvas.setPointerCapture(e.pointerId);
    updateCanvasCursor();
    return;
  }

  if (e.button !== 0) return;
  e.preventDefault();

  const p = clientToPixel(e.clientX, e.clientY);
  if (!p) return;

  // 按住 Alt 临时吸管 或 吸管工具
  if (e.altKey || state.altDown || state.tool === 'eyedropper') {
    handleEyedropperAt(p.x, p.y);
    return;
  }

  // 区域恢复（Shift+R）
  if (state.tool === 'region-restore') {
    if (!rt.ref) {
      setToast('当前帧缺少参考图 (ref)，无法区域恢复');
      return;
    }
    const res = regionRestore(rt.sprite, rt.ref, p.x, p.y, state.tolerance);
    if (res.changed) {
      syncSpriteCanvasFromBuffer(rt);
      commitEdit(rt);
      updateHoverStatus();
      setToast(`区域恢复完成：恢复了 ${res.count} 个像素（容差 ${state.tolerance}）`);
    } else {
      setToast(`区域恢复：无新增变化像素（匹配 ${res.matched} 个像素）`);
    }
    return;
  }

  // 区域擦除（Shift+E）
  if (state.tool === 'region-erase') {
    const res = regionErase(rt.sprite, p.x, p.y, state.tolerance);
    if (res.changed) {
      syncSpriteCanvasFromBuffer(rt);
      commitEdit(rt);
      updateHoverStatus();
      setToast(`区域擦除完成：清除了 ${res.count} 个像素（容差 ${state.tolerance}）`);
    } else {
      setToast('区域擦除：请点击精灵的不透明像素');
    }
    return;
  }

  // 连续笔刷类工具：restore / erase / brush
  if (state.tool === 'restore' && !rt.ref) {
    setToast('当前帧缺少参考图 (ref)，无法使用恢复工具');
    return;
  }

  state.isDrawing = true;
  state.strokeChanged = false;
  state.lastStrokePixel = p;
  els.stageCanvas.setPointerCapture(e.pointerId);

  const res = applyStroke(rt.sprite, rt.ref, state.tool, p.x, p.y, p.x, p.y, {
    size: state.brushSize,
    color: state.currentRgba,
  });
  if (res.changed) {
    state.strokeChanged = true;
    syncSpriteCanvasFromBuffer(rt);
    updateHoverStatus();
  }
}

function handlePointerMove(e) {
  if (state.isPanning) {
    state.panX = Math.round(state.panStartOffset.x + (e.clientX - state.panStartClient.x));
    state.panY = Math.round(state.panStartOffset.y + (e.clientY - state.panStartClient.y));
    renderStage();
    return;
  }

  const p = clientToPixel(e.clientX, e.clientY);
  const changedHover =
    (p === null) !== (state.hoverPixel === null) ||
    (p && state.hoverPixel && (p.x !== state.hoverPixel.x || p.y !== state.hoverPixel.y));
  state.hoverPixel = p;

  if (state.isDrawing && p) {
    const rt = getActiveRuntime();
    if (rt) {
      const prev = state.lastStrokePixel || p;
      const res = applyStroke(rt.sprite, rt.ref, state.tool, prev.x, prev.y, p.x, p.y, {
        size: state.brushSize,
        color: state.currentRgba,
      });
      state.lastStrokePixel = p;
      if (res.changed) {
        state.strokeChanged = true;
        syncSpriteCanvasFromBuffer(rt);
      }
    }
  }

  if (changedHover || state.isDrawing) {
    updateHoverStatus();
    renderStage();
  }
}

function handlePointerUp(e) {
  if (state.isPanning) {
    state.isPanning = false;
    els.stageCanvas.releasePointerCapture?.(e.pointerId);
    updateCanvasCursor();
    return;
  }
  if (state.isDrawing) {
    state.isDrawing = false;
    state.lastStrokePixel = null;
    els.stageCanvas.releasePointerCapture?.(e.pointerId);
    const rt = getActiveRuntime();
    if (rt && state.strokeChanged) {
      commitEdit(rt);
    }
    state.strokeChanged = false;
  }
}

/* ==================== 事件绑定 ==================== */

function bindEvents() {
  // 顶部按钮
  els.btnUndo.addEventListener('click', doUndo);
  els.btnRedo.addEventListener('click', doRedo);
  els.btnSave.addEventListener('click', () => saveCurrentFrame());
  els.btnCheck.addEventListener('click', () => runCheckForCurrentFrame());
  els.btnGrid.addEventListener('click', () => {
    state.showGrid = !state.showGrid;
    els.btnGrid.classList.toggle('active', state.showGrid);
    renderStage();
  });
  els.btnZoomIn.addEventListener('click', () => setZoom(state.zoom + (state.zoom >= 12 ? 4 : 2)));
  els.btnZoomOut.addEventListener('click', () => setZoom(state.zoom - (state.zoom > 12 ? 4 : 2)));
  els.btnFitView.addEventListener('click', fitCanvasToStage);
  els.btnTheme.addEventListener('click', () => {
    const cur = document.documentElement.getAttribute('data-theme');
    applyTheme(cur === 'dark' ? 'light' : 'dark');
  });

  // 画布背景切换
  for (const btn of document.querySelectorAll('[data-bg]')) {
    btn.addEventListener('click', () => {
      state.canvasBg = btn.dataset.bg;
      for (const b of document.querySelectorAll('[data-bg]')) {
        b.classList.toggle('active', b === btn);
      }
      renderStage();
    });
  }

  // 工具按钮
  for (const btn of document.querySelectorAll('.tool-btn')) {
    btn.addEventListener('click', () => setTool(btn.dataset.tool));
  }

  // 一键补全 / 一键清残留 / 全部帧一键补全
  els.btnFillMissing.addEventListener('click', doFillMissingCurrentFrame);
  els.btnClearResidue.addEventListener('click', doClearResidueCurrentFrame);
  els.btnFillAllFrames.addEventListener('click', () => doFillMissingAllFrames());

  // 帧列表右键菜单
  els.frameList.addEventListener('contextmenu', (e) => {
    if (state.frames.length === 0) return;
    e.preventDefault();
    showFrameContextMenu(e.clientX, e.clientY);
  });
  els.ctxFillCurrent.addEventListener('click', () => {
    hideFrameContextMenu();
    doFillMissingCurrentFrame();
  });
  els.ctxClearCurrent.addEventListener('click', () => {
    hideFrameContextMenu();
    doClearResidueCurrentFrame();
  });
  els.ctxFillAll.addEventListener('click', () => {
    hideFrameContextMenu();
    doFillMissingAllFrames();
  });
  window.addEventListener('pointerdown', (e) => {
    if (
      !els.frameContextMenu.classList.contains('hidden') &&
      !els.frameContextMenu.contains(e.target)
    ) {
      hideFrameContextMenu();
    }
  });

  // 画笔尺寸
  for (const btn of document.querySelectorAll('[data-size]')) {
    btn.addEventListener('click', () => {
      state.brushSize = Number(btn.dataset.size) || 1;
      for (const b of document.querySelectorAll('[data-size]')) {
        b.classList.toggle('active', b === btn);
      }
      renderStage();
    });
  }

  // 当前色与容差
  els.colorPicker.addEventListener('input', (e) => setCurrentColor(e.target.value));
  els.toleranceSlider.addEventListener('input', (e) => {
    state.tolerance = Number(e.target.value) || 0;
    els.toleranceValue.textContent = String(state.tolerance);
  });

  // 图层开关与透明度
  const bindLayer = (key, chkEl, rangeEl, valEl) => {
    chkEl.addEventListener('change', () => {
      state.layers[key].visible = chkEl.checked;
      renderStage();
    });
    rangeEl.addEventListener('input', () => {
      const pct = Number(rangeEl.value) || 0;
      state.layers[key].opacity = pct / 100;
      valEl.textContent = `${pct}%`;
      renderStage();
    });
  };
  bindLayer('ref', els.layerRefVisible, els.layerRefOpacity, els.layerRefOpacityVal);
  bindLayer('sprite', els.layerSpriteVisible, els.layerSpriteOpacity, els.layerSpriteOpacityVal);
  bindLayer('diff', els.layerDiffVisible, els.layerDiffOpacity, els.layerDiffOpacityVal);
  bindLayer('onion', els.layerOnionVisible, els.layerOnionOpacity, els.layerOnionOpacityVal);

  // 动画预览控制
  els.btnAnimToggle.addEventListener('click', () => {
    state.animPlaying = !state.animPlaying;
    els.btnAnimToggle.textContent = state.animPlaying ? '暂停' : '播放';
    if (state.animPlaying) scheduleNextAnimTick();
    else stopAnimLoop();
  });

  for (const btn of document.querySelectorAll('[data-anim-scale]')) {
    btn.addEventListener('click', () => {
      state.animScale = Number(btn.dataset.animScale) || 2;
      for (const b of document.querySelectorAll('[data-anim-scale]')) {
        b.classList.toggle('active', b === btn);
      }
      renderAnimFrame();
    });
  }

  for (const btn of document.querySelectorAll('[data-anim-bg]')) {
    btn.addEventListener('click', () => {
      state.animBg = btn.dataset.animBg;
      for (const b of document.querySelectorAll('[data-anim-bg]')) {
        b.classList.toggle('active', b === btn);
      }
      els.animPreviewBox.classList.remove('bg-checker', 'bg-light', 'bg-dark');
      els.animPreviewBox.classList.add(`bg-${state.animBg}`);
    });
  }

  // 未保存切换提示框按钮
  els.btnPromptSaveSwitch.addEventListener('click', async () => {
    const target = state.pendingSwitchIndex;
    closeUnsavedPrompt();
    const saved = await saveCurrentFrame();
    if (saved && target !== null) {
      await switchToFrame(target);
    }
  });
  els.btnPromptKeepSwitch.addEventListener('click', () => {
    const target = state.pendingSwitchIndex;
    closeUnsavedPrompt();
    if (target !== null) switchToFrame(target);
  });
  els.btnPromptDiscardSwitch.addEventListener('click', () => {
    const target = state.pendingSwitchIndex;
    const rt = getActiveRuntime();
    if (rt) {
      const reverted = rt.history.revertToSaved();
      rt.sprite.data.set(reverted);
      syncSpriteCanvasFromBuffer(rt);
      syncHeaderAndToolbar();
    }
    closeUnsavedPrompt();
    if (target !== null) switchToFrame(target);
  });
  els.btnPromptCancel.addEventListener('click', closeUnsavedPrompt);

  // 画布鼠标 / 滚轮事件
  els.stageCanvas.addEventListener('pointerdown', handlePointerDown);
  els.stageCanvas.addEventListener('pointermove', handlePointerMove);
  els.stageCanvas.addEventListener('pointerup', handlePointerUp);
  els.stageCanvas.addEventListener('pointercancel', handlePointerUp);
  els.stageCanvas.addEventListener('pointerleave', () => {
    if (!state.isDrawing && !state.isPanning) {
      state.hoverPixel = null;
      updateHoverStatus();
      renderStage();
    }
  });
  els.stageCanvas.addEventListener('auxclick', (e) => {
    if (e.button === 1) e.preventDefault();
  });
  els.stageCanvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const step = state.zoom >= 12 ? 2 : 1;
      const delta = e.deltaY < 0 ? step : -step;
      setZoom(state.zoom + delta, { x: e.clientX, y: e.clientY });
    },
    { passive: false }
  );

  // 键盘快捷键
  window.addEventListener('keydown', (e) => {
    const tag = (e.target && e.target.tagName) || '';
    const inTextField = tag === 'TEXTAREA' || (tag === 'INPUT' && e.target.type === 'text');

    // Ctrl+S 始终保存
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      saveCurrentFrame();
      return;
    }

    // 弹窗或右键菜单打开时，Esc 关闭
    if (e.key === 'Escape' && !els.frameContextMenu.classList.contains('hidden')) {
      e.preventDefault();
      hideFrameContextMenu();
      return;
    }

    if (state.pendingSwitchIndex !== null) {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeUnsavedPrompt();
      }
      return;
    }

    if (inTextField) return;

    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      const k = e.key.toLowerCase();
      if (e.shiftKey && (k === 'r' || e.code === 'KeyR')) {
        e.preventDefault();
        doFillMissingCurrentFrame();
        return;
      }
      if (e.shiftKey && (k === 'e' || e.code === 'KeyE')) {
        e.preventDefault();
        doClearResidueCurrentFrame();
        return;
      }
      if (k === 'z' && !e.shiftKey) {
        e.preventDefault();
        doUndo();
        return;
      }
      if (k === 'y' || (k === 'z' && e.shiftKey)) {
        e.preventDefault();
        doRedo();
        return;
      }
    }

    if (e.key === 'Alt') {
      state.altDown = true;
      updateCanvasCursor();
      return;
    }
    if (e.code === 'Space' && !e.repeat) {
      e.preventDefault();
      state.spaceDown = true;
      updateCanvasCursor();
      return;
    }

    if (e.ctrlKey || e.metaKey || e.altKey) return;

    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (state.activeIndex > 0) requestSwitchFrame(state.activeIndex - 1);
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (state.activeIndex >= 0 && state.activeIndex < state.frames.length - 1) {
        requestSwitchFrame(state.activeIndex + 1);
      }
      return;
    }

    const lower = e.key.toLowerCase();
    if (lower === 'r') {
      e.preventDefault();
      setTool(e.shiftKey ? 'region-restore' : 'restore');
    } else if (lower === 'e') {
      e.preventDefault();
      setTool(e.shiftKey ? 'region-erase' : 'erase');
    } else if (lower === 'b') {
      e.preventDefault();
      setTool('brush');
    } else if (lower === 'i') {
      e.preventDefault();
      setTool('eyedropper');
    } else if (lower === 'h') {
      e.preventDefault();
      setTool('pan');
    } else if (lower === 'q') {
      // Q: flip the reference layer (source frame with its background) on/off for quick comparison.
      e.preventDefault();
      els.layerRefVisible.checked = !els.layerRefVisible.checked;
      if (els.layerRefVisible.checked && Number(els.layerRefOpacity.value) === 0) {
        els.layerRefOpacity.value = '100';
        els.layerRefOpacity.dispatchEvent(new Event('input', { bubbles: true }));
      }
      els.layerRefVisible.dispatchEvent(new Event('change', { bubbles: true }));
    } else if (lower === 'g') {
      e.preventDefault();
      state.showGrid = !state.showGrid;
      els.btnGrid.classList.toggle('active', state.showGrid);
      renderStage();
    } else if (e.key === '+' || e.key === '=') {
      e.preventDefault();
      setZoom(state.zoom + (state.zoom >= 12 ? 4 : 2));
    } else if (e.key === '-') {
      e.preventDefault();
      setZoom(state.zoom - (state.zoom > 12 ? 4 : 2));
    }
  });

  window.addEventListener('keyup', (e) => {
    if (e.key === 'Alt') {
      state.altDown = false;
      updateCanvasCursor();
    }
    if (e.code === 'Space') {
      state.spaceDown = false;
      updateCanvasCursor();
    }
  });

  window.addEventListener('blur', () => {
    state.altDown = false;
    state.spaceDown = false;
    updateCanvasCursor();
  });

  window.addEventListener('resize', renderStage);
}

/* ==================== 启动入口 ==================== */

async function bootstrap() {
  initTheme();
  bindEvents();
  showOverlay('正在读取 edit/manifest.json…');

  try {
    const resp = await fetch('/api/manifest', { cache: 'no-store' });
    const data = await resp.json();
    if (!resp.ok) {
      throw new Error(data.error || `HTTP ${resp.status}`);
    }
    if (!Array.isArray(data.frames) || data.frames.length === 0) {
      throw new Error('manifest.json 中没有可编辑的帧（frames 为空）');
    }

    state.manifest = data;
    state.frames = data.frames;
    renderFrameList();
    await switchToFrame(0, { fit: true });
  } catch (err) {
    showOverlay(
      `无法加载精灵清单：\n${err.message}\n\n请确认 --root 目录中已生成 edit/manifest.json。`
    );
    setToast('加载 manifest 失败');
  }
}

bootstrap();
