'use strict';
const $ = id => document.getElementById(id);
const panel = !!$('copy');
const root = document.documentElement;
const system = matchMedia('(prefers-color-scheme: dark)');
let theme, variables = [], clicks = 0, ready = false, outside = $('card').className === 'on', pending, id = 1;
let hiddenCount, lastCount = 0, hookReport = '未见记录';
const known = /^(?:--color-(?:background|text|border|ring)-(?:primary|secondary|tertiary|inverse|ghost|info|danger|success|warning|disabled)|--font-(?:sans|mono|weight-(?:normal|medium|semibold|bold)|(?:text|heading)-(?:xs|sm|md|lg|xl|2xl|3xl)-(?:size|line-height))|--border-(?:radius-(?:xs|sm|md|lg|xl|full)|width-regular)|--shadow-(?:hairline|sm|md|lg))$/;
function context(ctx = {}) {
  if ('theme' in ctx) theme = ['light','dark'].includes(ctx.theme) ? ctx.theme : undefined;
  root.dataset.theme = theme || (system.matches ? 'dark' : 'light');
  if ('styles' in ctx) {
    for (const key of variables) root.style.removeProperty(key);
    const values = ctx.styles?.variables || {};
    variables = Object.keys(values).filter(k => known.test(k) && typeof values[k] === 'string').sort();
    for (const k of variables) {
      if (k.startsWith('--color-') && CSS.supports('color',values[k]) && !/var\(/.test(values[k]))
        root.style.setProperty(k,values[k]);
      if (k === '--font-sans' && !/[();{}]/.test(values[k])) root.style.setProperty(k,values[k]);
    }
  }
  if (!panel) return;
  $('theme').textContent = theme ? (theme === 'dark' ? '深色' : '浅色') : '未收到，跟随系统';
  $('vars').textContent = '主题变量（' + variables.length + '）';
  $('names').textContent = variables.join('\n') || '未收到';
}
system.addEventListener('change', () => context());
context();

function send(method, params, requestId) {
  if (parent === window) return;
  parent.postMessage({jsonrpc:'2.0',method,params,id:requestId},'*');
}
function show() {
  $('card').className = outside ? 'on' : 'off';
  $('line').textContent = outside ? '出门了，人在桌面上呢。' : panel ? '……才没有在等你。' : '哼，叫我干嘛。';
  $('act').textContent = outside ? '让她招个手' : '叫她出来';
  $('act').disabled = !ready || !!pending;
  if (panel) {
    $('home').hidden = !outside;
    $('home').disabled = !!pending;
    $('status').textContent = outside ? '在桌面上' : '窝里睡着了';
    $('counter').textContent = '本页 ' + clicks + ' 次 · 服务 ' + lastCount + ' 次';
  } else {
    $('act').hidden = outside;
  }
}
show();
function source(agent) {
  if (panel) $('source').textContent = agent ? '代理打开（有标记）' : '手动或未标记的代理';
}
function hooks(rows) {
  if (!panel || !Array.isArray(rows)) return;
  const labels = {probe_panel:'面板',probe_inline:'消息卡',probe_action:'按钮'};
  const hits = rows.filter(r => r?.event === 'PreToolUse' && Object.hasOwn(labels,r.tool)
    && typeof r.hasConversation === 'boolean');
  if (!hits.length) return;
  const recent = hits.at(-1);
  const label = r => labels[r.tool] + (r.hasConversation ? '有会话' : '无会话');
  $('hooks').textContent = '最近一次 · ' + label(recent);
  hookReport = [...new Set(hits.map(label))].join('、');
}
function restored() {
  if (panel && clicks) $('kept').textContent = '保留了 ' + clicks + ' 次';
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) hiddenCount = clicks;
  else if (hiddenCount === clicks) restored();
});
window.addEventListener('pageshow', event => { if (event.persisted) restored(); });

function snapshot(result) {
  const data = result?.structuredContent;
  if (!data || !Number.isSafeInteger(data.count) || data.count < 0) return false;
  lastCount = data.count;
  outside = data.outside === true;
  hooks(result._meta?.events);
  return true;
}
function act(action) {
  if (!ready || pending) return;
  pending = {id:++id,action};
  $('act').disabled = true;
  if (panel) {
    $('home').disabled = true;
    $('report').hidden = true;
    $('feedback').textContent = '';
    if (action === 'summon') {
      $('status').textContent = '正在出门';
      $('line').textContent = '等一下，耳朵还没理好。';
      $('card').className = 'busy';
    }
  }
  send('tools/call',{name:'probe_action',arguments:{action,from:panel?'panel':'inline'}},pending.id);
}
$('act').onclick = () => act(outside ? 'ping' : 'summon');
if (panel) $('home').onclick = () => act('dismiss');

window.addEventListener('message', async event => {
  const msg = event.data;
  if (event.source !== parent || parent === window || msg?.jsonrpc !== '2.0') return;
  if (msg.method === 'ping' && msg.id !== undefined) {
    parent.postMessage({jsonrpc:'2.0',id:msg.id,result:{}},'*');
    return;
  }
  if (msg.id === 1 && !ready && !msg.method) {
    if (msg.error || !msg.result) {
      $('notice').textContent = '连接失败，请重开测试卡。';
      return;
    }
    context(msg.result.hostContext);
    ready = true;
    send('ui/notifications/initialized',{});
    if (!panel) send('ui/notifications/size-changed',{height:120});
    show();
  } else if (!ready) return;
  else if (msg.method === 'ui/notifications/host-context-changed') context(msg.params);
  else if (msg.method === 'ui/notifications/tool-input') source(msg.params?.arguments?.source === 'agent');
  else if (msg.method === 'ui/notifications/tool-result' && !pending) {
    if (snapshot(msg.params)) {
      const data = msg.params.structuredContent;
      source(data.agent);
      if (panel && clicks) restored();
      else if (panel && data.panelClicks > 0) $('kept').textContent = '本页已重置，服务仍有记录';
      show();
    }
  } else if (pending && msg.id === pending.id && !msg.method) {
    if (msg.error || msg.result?.isError || !snapshot(msg.result)) {
      $('notice').textContent = '按钮未成功，请重试。';
    } else {
      if (panel && pending.action === 'summon') {
        await Promise.allSettled(document.querySelector('.sprite').getAnimations().map(a => a.finished));
      }
      clicks++;
      if (panel && clicks === 1 && $('kept').textContent.startsWith('按一次'))
        $('kept').textContent = '重开会话再看本页次数';
      $('notice').textContent = panel ? '按钮测试成功 · 只模拟，不会启动桌宠。' : '测试成功 · ' + lastCount + ' 次';
    }
    pending = undefined;
    show();
  }
});

if (panel) $('copy').onclick = async () => {
  const report = ['氖猫测试',$('source').textContent,'主题 ' + $('theme').textContent,
    '变量 ' + (variables.length > 6 ? variables.length + ' 项，含 ' + variables.slice(0,6).join(' ') : variables.join(' ') || '无'),$('counter').textContent,
    '重开 ' + $('kept').textContent,'钩子 ' + hookReport].join('\n');
  $('report').hidden = true;
  try {
    await navigator.clipboard.writeText(report);
    $('feedback').textContent = '已复制测试结果。';
  } catch {
    $('report').value = report;
    $('report').hidden = false;
    $('report').focus();
    $('report').select();
    $('feedback').textContent = '请手动复制选中的结果。';
  }
};
send('ui/initialize',{protocolVersion:'2026-01-26',
  appInfo:{name:'agy-mascot-probe',version:'0.1.0'},appCapabilities:{}},1);
