const $ = (id) => document.getElementById(id);
const video = $('video');
const pasted = $('pasted');
const form = $('annotation');
const description = $('description');
const surface = $('roi-surface');
const box = $('roi-box');
const timeline = $('timeline');
const dimensions = { width: 0, height: 0 };
const labels = {
  angle: ['正面', '3/4右', '3/4左', '正侧右', '正侧左', '背面', '毛球'],
  who: [['big', '大氖猫'], ['mini', '小氖猫']],
  expr: ['死鱼眼', '闭眼', '开心笑', '大笑', '压眉不满', '斜睨', '震惊', '哭', '疑惑', '困', '其他'],
  usability: ['高', '中', '低'],
};
const remembered = ['angle', 'who'];
const fields = Object.fromEntries(Object.keys(labels).map((key) => [key, '']));
const choiceButtons = {};
let videos = [];
let entries = [];
let selectedVideo;
let mode = 'video';
let frameNumber = 0;
let roi = null;
let drag = null;
let busy = false;
let sourceChange = 0;

async function api(url, options) {
  const response = await fetch(url, options);
  if (!response.ok) throw new Error((await response.json()).error);
  return response.status === 204 ? null : response.json();
}

function status(message, error = false) {
  $('status').textContent = message;
  $('status').dataset.error = error;
}

function report(error) {
  status(error.message, true);
}

function setChoice(key, value) {
  fields[key] = value;
  for (const button of choiceButtons[key]) button.setAttribute('aria-pressed', button.value === value);
}

for (const [key, options] of Object.entries(labels)) {
  choiceButtons[key] = options.map((option) => {
    const [value, label] = Array.isArray(option) ? option : [option, option];
    const button = document.createElement('button');
    button.type = 'button';
    button.value = value;
    button.textContent = label;
    button.addEventListener('click', () => {
      setChoice(key, fields[key] === value ? '' : value);
      if (remembered.includes(key)) localStorage.setItem(`picker.${key}`, fields[key]);
    });
    $(key).append(button);
    return button;
  });
  setChoice(key, remembered.includes(key) ? localStorage.getItem(`picker.${key}`) ?? '' : '');
}

function mediaReady() {
  return Boolean(dimensions.width) && (mode === 'pasted' || video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA);
}

function canSelect() {
  return mediaReady() && (mode === 'pasted' || (video.paused && !video.seeking));
}

function maxFrame() {
  // The container duration can include a short audio tail after the last video frame.
  return Number.isFinite(video.duration) ? Math.max(0, Math.round(video.duration * selectedVideo.fps) - 1) : 0;
}

function update() {
  const isVideo = mode === 'video';
  const ready = mediaReady();
  const canDraw = canSelect();
  $('frame').hidden = !ready;
  $('placeholder').hidden = ready;
  video.hidden = !isVideo;
  pasted.hidden = isVideo;
  $('transport').hidden = !isVideo;
  $('paste-fields').hidden = isVideo;
  $('back-video').hidden = isVideo || !selectedVideo;
  $('play').textContent = video.paused ? '播放' : '暂停';
  for (const id of ['play', 'prev', 'next', 'timeline']) $(id).disabled = !ready;
  $('time').textContent = ready && isVideo ? `${(frameNumber / selectedVideo.fps).toFixed(3)} 秒 · 第 ${frameNumber} 帧` : '—';
  timeline.max = isVideo && selectedVideo ? maxFrame() : 0;
  timeline.value = frameNumber;

  surface.setAttribute('aria-disabled', !canDraw);
  box.hidden = !roi || !canDraw;
  if (!box.hidden) {
    const [x0, y0, x1, y1] = roi;
    box.style.left = `${100 * x0 / dimensions.width}%`;
    box.style.top = `${100 * y0 / dimensions.height}%`;
    box.style.width = `${100 * (x1 - x0) / dimensions.width}%`;
    box.style.height = `${100 * (y1 - y0) / dimensions.height}%`;
  }
  $('roi-size').textContent = !box.hidden ? `框选 ${roi[2] - roi[0]} × ${roi[3] - roi[1]} px`
    : mode === 'pasted' ? (ready ? `整张截图 ${dimensions.width} × ${dimensions.height} px，可拖动裁剪` : '正在读取截图…')
      : '暂停后拖动鼠标框选角色';
  $('clear-roi').disabled = !roi || !canDraw;
  $('save').disabled = busy || !canDraw || Boolean(drag) || (isVideo && !roi);
  $('export').disabled = busy || !entries.length;
}

function setDimensions(width, height) {
  dimensions.width = width;
  dimensions.height = height;
  if (width && height) $('frame').style.setProperty('--ratio', width / height);
}

function seekFrame(number) {
  if (!selectedVideo || !Number.isFinite(video.duration)) return;
  video.pause();
  frameNumber = Math.max(0, Math.min(maxFrame(), number));
  // Seek inside the requested frame, away from rounded media timestamps.
  const seconds = Math.min((frameNumber + 0.5) / selectedVideo.fps, video.duration - 0.000001);
  if (Math.abs(video.currentTime - seconds) > 0.000001) video.currentTime = Math.max(0, seconds);
  update();
}

function showVideo(info, number = 0, selectedRoi = null) {
  sourceChange += 1;
  video.pause();
  mode = 'video';
  pasted.removeAttribute('src');
  selectedVideo = info;
  roi = selectedRoi;
  drag = null;
  $('source-title').textContent = info.title;
  $('placeholder').textContent = '正在加载视频…';
  const url = `/api/video?bv=${info.bv}`;
  if (video.getAttribute('src') === url && video.readyState >= HTMLMediaElement.HAVE_METADATA) {
    setDimensions(video.videoWidth, video.videoHeight);
    seekFrame(number);
  } else {
    setDimensions(0, 0);
    frameNumber = number;
    video.src = url;
  }
  for (const button of $('video-list').querySelectorAll('button')) {
    button.setAttribute('aria-current', button.value === info.bv);
  }
  update();
}

video.addEventListener('loadedmetadata', () => {
  if (mode !== 'video') return;
  setDimensions(video.videoWidth, video.videoHeight);
  seekFrame(frameNumber);
});
video.addEventListener('timeupdate', () => {
  if (mode !== 'video' || video.paused) return;
  frameNumber = Math.min(maxFrame(), Math.floor(video.currentTime * selectedVideo.fps));
  update();
});
for (const event of ['loadeddata', 'seeked', 'play', 'pause']) video.addEventListener(event, update);
video.addEventListener('ended', () => {
  if (mode === 'video') seekFrame(maxFrame());
});
video.addEventListener('error', () => {
  if (mode !== 'video' || !video.error) return;
  $('placeholder').textContent = '无法播放该视频。请确认文件可读，或使用支持 AV1 的浏览器。';
  setDimensions(0, 0);
  update();
});

function togglePlay() {
  if (mode !== 'video' || !mediaReady() || drag) return;
  if (video.paused) video.play().catch(report);
  else seekFrame(Math.floor(video.currentTime * selectedVideo.fps));
}

function step(amount) {
  if (mode !== 'video' || !dimensions.width || drag) return;
  const base = video.paused ? frameNumber : Math.floor(video.currentTime * selectedVideo.fps);
  seekFrame(base + amount);
}

$('play').addEventListener('click', togglePlay);
$('prev').addEventListener('click', () => step(-1));
$('next').addEventListener('click', () => step(1));
timeline.addEventListener('input', () => seekFrame(Number(timeline.value)));
$('back-video').addEventListener('click', () => showVideo(selectedVideo, frameNumber));
$('clear-roi').addEventListener('click', () => {
  roi = null;
  update();
});

function pointerPoint(event) {
  const rect = surface.getBoundingClientRect();
  const fraction = (value, start, size) => Math.max(0, Math.min(1, (value - start) / size));
  return [Math.round(fraction(event.clientX, rect.left, rect.width) * dimensions.width),
    Math.round(fraction(event.clientY, rect.top, rect.height) * dimensions.height)];
}

surface.addEventListener('pointerdown', (event) => {
  if (!canSelect() || drag || event.button !== 0) return;
  drag = { id: event.pointerId, start: pointerPoint(event), previous: roi };
  roi = null;
  surface.setPointerCapture(event.pointerId);
  update();
});

function moveBox(event) {
  const [x0, y0] = drag.start;
  const [x1, y1] = pointerPoint(event);
  roi = x0 === x1 || y0 === y1 ? null : [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)];
}

surface.addEventListener('pointermove', (event) => {
  if (drag?.id !== event.pointerId) return;
  moveBox(event);
  update();
});
surface.addEventListener('pointerup', (event) => {
  if (drag?.id !== event.pointerId) return;
  moveBox(event);
  roi ??= drag.previous;
  drag = null;
  update();
});
surface.addEventListener('lostpointercapture', (event) => {
  if (drag?.id !== event.pointerId) return;
  roi = drag.previous;
  drag = null;
  update();
});

async function showPaste(src, bv = '', seconds = null) {
  const change = ++sourceChange;
  if (mode === 'video' && selectedVideo && !video.paused) seekFrame(Math.floor(video.currentTime * selectedVideo.fps));
  mode = 'pasted';
  roi = null;
  drag = null;
  setDimensions(0, 0);
  $('source-title').textContent = '粘贴条目';
  $('placeholder').textContent = '正在读取截图…';
  $('paste-bv').value = bv;
  $('paste-time').value = seconds ?? '';
  pasted.src = src;
  update();
  try {
    await pasted.decode();
    if (change !== sourceChange) return;
    setDimensions(pasted.naturalWidth, pasted.naturalHeight);
  } catch {
    if (change !== sourceChange) return;
    $('placeholder').textContent = '无法读取截图，请重新粘贴。';
  }
  update();
}

document.addEventListener('paste', async (event) => {
  const file = Array.from(event.clipboardData?.items ?? []).find((item) => item.type.startsWith('image/'))?.getAsFile();
  if (!file) return;
  event.preventDefault();
  // The decoded image remains drawable after its object URL is revoked.
  const url = URL.createObjectURL(file);
  try {
    await showPaste(url);
  } finally {
    URL.revokeObjectURL(url);
  }
});

document.addEventListener('keydown', (event) => {
  if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey ||
      event.target.closest('input, textarea, select, summary, [contenteditable]')) return;
  if (mode === 'video' && ['Space', 'Comma', 'Period'].includes(event.code)) {
    event.preventDefault();
    if (event.code === 'Space') {
      if (!event.repeat) togglePlay();
    } else {
      step((event.code === 'Comma' ? -1 : 1) * (event.shiftKey ? 10 : 1));
    }
  } else if (event.key === 'Enter' && !event.target.closest('button') && !$('save').disabled) {
    event.preventDefault();
    if (!event.repeat) form.requestSubmit();
  }
});

function createCanvas(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function capture() {
  const { width, height } = dimensions;
  const full = createCanvas(width, height);
  full.getContext('2d').drawImage(mode === 'video' ? video : pasted, 0, 0);
  const bounds = roi ?? [0, 0, width, height];
  const [x0, y0, x1, y1] = bounds;
  const px = (x1 - x0) * 0.08;
  const py = (y1 - y0) * 0.08;
  const left = Math.max(0, Math.floor(x0 - px));
  const top = Math.max(0, Math.floor(y0 - py));
  const cropWidth = Math.min(width, Math.ceil(x1 + px)) - left;
  const cropHeight = Math.min(height, Math.ceil(y1 + py)) - top;
  const crop = createCanvas(cropWidth, cropHeight);
  crop.getContext('2d').drawImage(full, left, top, cropWidth, cropHeight, 0, 0, cropWidth, cropHeight);
  const encode = (canvas) => canvas.toDataURL('image/png').split(',')[1];
  return { roi: bounds, crop: encode(crop), full: mode === 'video' ? encode(full) : undefined };
}

async function runTask(operation) {
  if (busy) return;
  busy = true;
  update();
  try {
    await operation();
  } catch (error) {
    report(error);
  } finally {
    busy = false;
    update();
  }
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  if ($('save').disabled) return;
  const draft = description.value;
  if (!draft.trim()) {
    status('请输入描述', true);
    description.focus();
    return;
  }
  runTask(async () => {
    const isVideo = mode === 'video';
    const data = { ...Object.fromEntries(new FormData(form)), ...fields, description: draft.trim(), kind: mode,
      bv: isVideo ? selectedVideo.bv : $('paste-bv').value,
      rep_f: isVideo ? frameNumber : null,
      rep_t: isVideo || $('paste-time').value === '' ? null : $('paste-time').valueAsNumber,
      ...capture() };
    status('正在保存…');
    const entry = await api('/api/entries', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data) });
    if (description.value === draft) {
      description.value = '';
      for (const field of form.querySelectorAll('input[name]')) {
        if (field.value === data[field.name]) field.value = '';
      }
      for (const key of ['expr', 'usability']) if (fields[key] === data[key]) setChoice(key, '');
    }
    entries.push(entry);
    renderEntries();
    status(`已保存 ${entry.id}`);
  });
});

const imageUrl = (entry) => `/api/image?id=${entry.id}&kind=crop`;

function openEntry(entry) {
  if (entry.kind === 'pasted') {
    showPaste(imageUrl(entry), entry.bv, entry.rep_t);
  } else {
    const info = videos.find((item) => item.bv === entry.bv);
    if (info) showVideo(info, entry.rep_f, entry.roi);
    else status(`找不到原视频 ${entry.bv}`, true);
  }
}

function renderEntries() {
  $('count').textContent = entries.length;
  $('entries').replaceChildren(...Array.from(entries).reverse().map((entry) => {
    const row = document.createElement('div');
    row.className = 'entry';
    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'entry-detail';
    open.addEventListener('click', () => openEntry(entry));
    const image = new Image();
    image.src = imageUrl(entry);
    image.alt = '';
    image.loading = 'lazy';
    const text = document.createElement('span');
    const id = document.createElement('small');
    id.textContent = entry.id;
    text.append(id, entry.description);
    open.append(image, text);
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'delete';
    remove.textContent = '删除';
    remove.setAttribute('aria-label', `删除 ${entry.id}`);
    remove.addEventListener('click', () => {
      if (busy || !confirm(`删除 ${entry.id} 及其图片？`)) return;
      runTask(async () => {
        await api(`/api/entries?id=${entry.id}`, { method: 'DELETE' });
        entries = entries.filter((item) => item.id !== entry.id);
        renderEntries();
        status(`已删除 ${entry.id}`);
      });
    });
    row.append(open, remove);
    return row;
  }));
  if (!entries.length) $('entries').textContent = '还没有保存的条目';
}

function wrapText(ctx, text, maxWidth) {
  const lines = [];
  let line = '';
  for (const char of text) {
    if (line && ctx.measureText(line + char).width > maxWidth) {
      lines.push(line);
      line = '';
    }
    line += char;
  }
  if (line) lines.push(line);
  return lines;
}

async function drawSheet(items) {
  const columns = Math.min(items.length, Math.max(4, Math.ceil(Math.sqrt(items.length))));
  const cellWidth = 230;
  const thumbHeight = 152;
  const lineHeight = 20;
  const measure = createCanvas(1, 1).getContext('2d');
  const font = '15px system-ui, "Microsoft YaHei", sans-serif';
  measure.font = font;
  const rows = [];
  let height = 0;
  for (let i = 0; i < items.length; i += columns) {
    const cells = items.slice(i, i + columns).map((entry) => ({ entry,
      lines: wrapText(measure, entry.description, cellWidth - 24) }));
    const rowHeight = thumbHeight + 42 + lineHeight * Math.max(...cells.map((cell) => cell.lines.length));
    rows.push({ cells, top: height });
    height += rowHeight;
  }
  const canvas = createCanvas(columns * cellWidth, height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#1b1a24';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.font = font;
  ctx.textBaseline = 'top';
  for (const { cells, top } of rows) {
    await Promise.all(cells.map(async ({ entry, lines }, column) => {
      const image = new Image();
      image.src = imageUrl(entry);
      await image.decode();
      const left = column * cellWidth + 12;
      const scale = Math.min((cellWidth - 24) / image.width, thumbHeight / image.height);
      const width = image.width * scale;
      const imgHeight = image.height * scale;
      ctx.drawImage(image, left + (cellWidth - 24 - width) / 2, top + 12 + (thumbHeight - imgHeight) / 2, width, imgHeight);
      ctx.fillStyle = '#dfc8ff';
      ctx.fillText(entry.id, left, top + thumbHeight + 17);
      ctx.fillStyle = '#fff';
      lines.forEach((line, i) => ctx.fillText(line, left, top + thumbHeight + 37 + i * lineHeight));
    }));
  }
  return new Promise((resolve, reject) => canvas.toBlob((blob) => {
    if (blob) resolve(blob);
    else reject(new Error('联系表过大，无法生成 PNG'));
  }, 'image/png'));
}

$('export').addEventListener('click', () => runTask(async () => {
  status('正在生成联系表…');
  entries = await api('/api/entries');
  renderEntries();
  if (!entries.length) throw new Error('没有可导出的条目');
  const png = await drawSheet(entries);
  await api('/api/sheet', { method: 'POST', headers: { 'Content-Type': 'image/png' }, body: png });
  status('已导出 sheet-manual.png');
}));

async function loadVideos() {
  videos = await api('/api/videos');
  $('video-list').replaceChildren(...videos.map((info) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.value = info.bv;
    button.className = 'video-link';
    const title = document.createElement('span');
    title.textContent = info.title;
    const code = document.createElement('small');
    code.textContent = info.bv;
    button.append(title, code);
    button.addEventListener('click', () => showVideo(info));
    $('paste-bv').append(new Option(`${info.bv} · ${info.title}`, info.bv));
    return button;
  }));
  if (!videos.length) $('video-list').textContent = '没有找到视频，可直接粘贴截图。';
  if (videos.length && mode === 'video' && !selectedVideo) showVideo(videos[0]);
}

loadVideos().catch((error) => { $('video-list').textContent = error.message; });
api('/api/entries').then((items) => {
  entries = items;
  renderEntries();
  update();
}).catch((error) => { $('entries').textContent = error.message; });
