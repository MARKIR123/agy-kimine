import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MainSessionController } from '../src/main/main-session/controller.js';
import { MAIN_PERSONA } from '../src/main/main-session/persona.js';
import { SessionRegistry } from '../src/main/registry.js';
import type { BridgeEvent } from '../src/shared/types.js';

let dir: string, file: string, registry: SessionRegistry;
const bubble = vi.fn(), chat = vi.fn(), completed = vi.fn(), connection = vi.fn();
let foreground = false;
const petState = vi.fn<() => string | null>(() => null);
const create = () => new MainSessionController({ dir, registry, bubble, chat, completed, connection, petState, changed: vi.fn(),
  faces: () => ['happy'], foreground: async () => foreground, look: async () => ({ ok: false, reason: '拒绝' }) });
const event = (ev: BridgeEvent['ev'], overrides: Partial<BridgeEvent> = {}): BridgeEvent =>
  ({ ev, store: 'desktop', conversationId: 'a', t: Date.now(), transcriptPath: file, ...overrides });
const next = (c: MainSessionController) => c.nextKnock(new AbortController().signal);
function row(step_index: number, type: string, content = '', source = 'SYSTEM_SDK') {
  appendFileSync(file, JSON.stringify({ step_index, type, content, source }) + '\n');
}
it('does not replay a desktop wake-up message when its first hook was offline',async()=>{
  ready();
  row(0,'USER_INPUT','叫醒她','USER_EXPLICIT');
  const c=create();
  row(1,'PLANNER_RESPONSE','主会话已有回答','MODEL');
  await c.onHook(event('Stop'));
  expect(bubble).not.toHaveBeenCalled();
  expect(chat).not.toHaveBeenCalled();
  expect(c.takeInjection(event('PreInvocation')).some(step=>'userMessage' in step)).toBe(false);
});

function ready() {
  const c = create();
  c.bind('a');
  const poll = next(c);
  return { c, poll };
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  petState.mockReturnValue(null);
  foreground = false;
  dir = mkdtempSync(join(tmpdir(), 'controller-'));
  file = join(dir, 'fake.jsonl');
  writeFileSync(file, '');
  registry = new SessionRegistry();
  registry.applyHook(event('SessionStart'));
});
afterEach(() => { vi.useRealTimers(); rmSync(dir, { recursive: true, force: true }); });

it('counts only fresh explicit root input once, including a late interjection',async()=>{
  row(0,'USER_INPUT','older','USER_EXPLICIT');
  const {c}=ready();
  const pre=event('PreInvocation');
  row(1,'USER_INPUT','[pet] 心跳');
  row(2,'USER_INPUT','[pet] knock','USER_EXPLICIT');
  row(3,'USER_INPUT','来自桌宠输入框');
  appendFileSync(file,JSON.stringify({type:'USER_INPUT',step_index:4,content:'unknown'})+'\n');
  c.takeInjection(pre);
  expect(c.state().userInputSeq).toBe(0);
  row(5,'USER_INPUT','private message','USER_EXPLICIT');
  c.takeInjection({...pre,conversationId:'child',rootConversationId:'a'});
  c.takeInjection({...pre,rootConversationId:'elsewhere'});
  expect(c.state().userInputSeq).toBe(0);
  c.takeInjection(pre);
  c.takeInjection(pre);
  expect(c.state().userInputSeq).toBe(1);
  expect(JSON.stringify(c.state())).not.toContain('private message');
  row(6,'USER_INPUT','next','USER_EXPLICIT');
  row(7,'PLANNER_RESPONSE','ok');
  await c.onHook(event('Stop'));
  expect(c.state().userInputSeq).toBe(2);
  const restarted=create();
  restarted.takeInjection(pre);
  expect(restarted.state().userInputSeq).toBe(0);
  registry.applyHook(event('SessionStart',{conversationId:'b'}));
  c.bind('b');
  c.takeInjection({...pre,conversationId:'b'});
  expect(c.state().userInputSeq).toBe(2);
});

it('migrates a legacy binding, saves plain nicknames, switches offline and removes the current session',()=>{
  writeFileSync(join(dir,'main-session.json'),JSON.stringify({conversationId:'old',title:'旧会话',boundAt:1}));
  const c=create();
  expect(c.candidates()).toEqual([{id:'old',title:'旧会话',updatedAt:1}]);
  c.bind('a','<b>工作</b>');
  c.editSaved('a','长'.repeat(25));
  expect(c.state().bound?.title).toBe('<b>工作</b>');
  c.editSaved('a','新昵称');
  c.select(null);
  const restarted=create();
  expect(restarted.candidates().map(s=>s.title)).toEqual(['新昵称','旧会话']);
  restarted.select('old');
  expect(restarted.state().bound?.conversationId).toBe('old');
  restarted.editSaved('old');
  expect(restarted.state().bound).toBeNull();
  expect(create().candidates().map(s=>s.id)).toEqual(['a']);
});

it('offers only desktop roots and prompts once per restart, polls for 25 seconds', async () => {
  registry.applyHook(event('SessionStart', { conversationId: 'b', t: Date.now() + 1 }));
  registry.applyHook(event('SessionStart', { conversationId: 'c', rootConversationId: 'a' }));
  registry.applyHook(event('SessionStart', { conversationId: 'cli', store: 'cli' }));
  const c = create();
  expect(c.candidates()).toEqual([]);
  c.select('b');
  expect(c.state().bound).toBeNull();
  c.bind('c');
  expect(c.state().bound).toBeNull();
  const p = next(c);
  vi.advanceTimersByTime(25000);
  expect(await p).toBeNull();
  expect(c.state().online).toBe(true);
  vi.advanceTimersByTime(10001);
  expect(c.state().online).toBe(false);
  void next(c);
  c.prompt(false); c.prompt(false);
  expect(bubble).not.toHaveBeenCalled();
  c.prompt(true); c.prompt(true);
  const restarted=create();
  void next(restarted);
  restarted.prompt(true);
  expect(bubble).toHaveBeenCalledTimes(2);
  expect(bubble).toHaveBeenCalledWith({kind:'say',text:'请在桌面端输入 /kimine 绑定',choose:true});
});

it('delivers three in order only to main, confirms only injected copies and shows full reply', async () => {
  const { c, poll } = ready();
  foreground = true;
  for (const t of ['一','二','二']) c.send(t);
  expect(await poll).toMatchObject({ conversationId: 'a' });
  const pre = event('PreInvocation');
  expect(c.takeInjection({ ...pre, conversationId: 'b' })).toEqual([]);
  expect(c.takeInjection({ ...pre, rootConversationId: 'other' })).toEqual([]);
  expect(c.takeInjection({ ...pre, conversationId: 'child', rootConversationId: 'a' })).toEqual([]);
  expect(c.takeInjection(pre).slice(1)).toEqual(['一','二','二'].map(userMessage => ({ userMessage })));
  expect(c.takeInjection(pre)).toEqual([]);
  expect(c.askedByUser()).toBe(true);
  row(1, 'USER_INPUT', '一');
  row(2, 'USER_INPUT', '二');
  row(3, 'USER_INPUT', '二', 'USER_EXPLICIT');
  row(4, 'PLANNER_RESPONSE', '回复'.repeat(2500));
  await c.onHook(event('Stop'));
  expect(c.state().delivery).toBe('failed');
  expect(bubble).toHaveBeenCalledWith({ kind: 'reply', text: '回复'.repeat(2500) });
  expect(chat).toHaveBeenCalledWith('cat', '回复'.repeat(2500));
  expect(completed).toHaveBeenCalledExactlyOnceWith(expect.any(String),true);
  expect(c.takeInjection(pre)).toEqual([]);
  c.retry(c.state().failedId!);
  expect(c.takeInjection(pre)).toEqual([{ userMessage: '二' }]);
});

it('only settles confirmed user turns and ignores empty knocks and repeated Stop',async()=>{
  const {c,poll}=ready();
  c.send('打断');
  await poll;
  c.takeInjection(event('PreInvocation'));
  row(1,'USER_INPUT','打断');
  row(2,'PLANNER_RESPONSE','开始');
  await c.onHook(event('Stop',{terminationReason:'CANCELLED'}));
  expect(completed).toHaveBeenCalledExactlyOnceWith(expect.any(String),false);
  completed.mockClear();
  c.takeInjection(event('PreInvocation'));
  row(3,'PLANNER_RESPONSE','。');
  await c.onHook(event('Stop'));
  expect(completed).not.toHaveBeenCalled();
  c.takeInjection(event('PreInvocation'));
  row(4,'USER_INPUT','继续','USER_EXPLICIT');
  row(5,'PLANNER_RESPONSE','好的');
  await c.onHook(event('Stop'));
  await c.onHook(event('Stop'));
  expect(completed).toHaveBeenCalledExactlyOnceWith(expect.any(String),true);
});

it('persists offline and interrupted messages without re-sending on reconnect or rebind', () => {
  const c = create();
  c.bind('a');
  c.send('离线');
  expect(c.state().delivery).toBe('failed');
  expect(bubble).toHaveBeenCalledWith(expect.objectContaining({ text: 'Antigravity 没开，或者插件没装好' }));
  const restored = create();
  void next(restored);
  const pre = event('PreInvocation');
  expect(restored.takeInjection(pre).some(s => 'userMessage' in s)).toBe(false);
  restored.retry(restored.state().failedId!);
  expect(restored.takeInjection(pre)).toContainEqual({ userMessage: '离线' });
  const afterCrash = create();
  const failedId = afterCrash.state().failedId!;
  expect(afterCrash.state().delivery).toBe('failed');
  registry.applyHook(event('SessionStart', { conversationId: 'b' }));
  afterCrash.bind('b');
  afterCrash.retry(failedId);
  expect(afterCrash.takeInjection(pre)).toEqual([]);
  expect(afterCrash.takeInjection({ ...pre, conversationId: 'b' }).some(s => 'userMessage' in s)).toBe(false);
});

it.each(['idle','error','working','waiting'] as const)('handles 20 second timeout while %s', status => {
  const { c } = ready();
  if (status === 'working') registry.applyHook(event('PreToolUse'));
  if (status === 'waiting') {
    registry.applyHook(event('PreToolUse',{tool:{id:'1',name:'run_command',label:'命令'}}));
    registry.tick(Date.now()+30001);
    expect(registry.aggregate()).toBe('maybe-waiting');
  }
  if (status === 'error') registry.applyHook(event('Stop',{terminationReason:'ERROR'}));
  c.send('内容');
  vi.advanceTimersByTime(20000);
  const busy = ['working','waiting'].includes(status);
  expect(c.state().delivery).toBe(busy ? 'waiting-busy' : 'failed');
  if (busy) expect(c.takeInjection(event('PreInvocation'))).toContainEqual({ userMessage: '内容' });
  else expect(c.takeInjection(event('PreInvocation'))).not.toContainEqual({ userMessage: '内容' });
});

it('handles archived sessions, stale knock results and reconnect after a crash before take', async () => {
  const { c, poll } = ready();
  c.send('一');
  const job = (await poll)!;
  c.knockResult({ id: job.id, ok: false, error: 'archived' });
  expect(c.state().delivery).toBe('failed');
  c.retry(c.state().failedId!);
  c.knockResult({ id: job.id, ok: false });
  expect(c.state().delivery).toBe('sending');
  const restored = create();
  void next(restored);
  expect(restored.state().delivery).toBe('failed');
});

it('suppresses old replies, tool-only stops, cancelled and knock-only turns, retries slow writes', async () => {
  vi.useRealTimers();
  const { c, poll } = ready();
  row(0, 'PLANNER_RESPONSE', '上一轮');
  c.send('一');
  const job = (await poll)!;
  c.takeInjection(event('PreInvocation'));
  c.knockResult({ id: job.id, ok: false });
  row(1, 'USER_INPUT', '一');
  row(2, 'PLANNER_RESPONSE');
  setTimeout(() => row(3, 'PLANNER_RESPONSE', '晚到'), 180);
  await c.onHook(event('Stop'));
  expect(c.state().delivery).toBe('idle');
  expect(bubble).toHaveBeenCalledExactlyOnceWith({ kind: 'reply', text: '晚到' });
  c.takeInjection(event('PreInvocation'));
  row(4, 'PLANNER_RESPONSE', '。');
  await c.onHook(event('Stop'));
  c.takeInjection(event('PreInvocation'));
  row(5, 'PLANNER_RESPONSE');
  await c.onHook(event('Stop', { terminationReason: 'CANCELLED' }));
  expect(bubble).toHaveBeenCalledTimes(1);
}, 8000);

it('fails a timed-out injection once, even if older history has the same words', async () => {
  vi.useRealTimers();
  const { c } = ready();
  row(0, 'USER_INPUT', '相同');
  c.send('相同');
  c.takeInjection(event('PreInvocation'));
  await c.onHook(event('Stop'));
  expect(c.state().delivery).toBe('failed');
  expect(c.takeInjection(event('PreInvocation'))).not.toContainEqual({ userMessage: '相同' });
});

it('filters foreground desktop replies and speaks once per turn while children run', async () => {
  const { c } = ready();
  foreground = true;
  row(0, 'USER_INPUT', '看', 'USER_EXPLICIT');
  c.takeInjection(event('PreInvocation', { lastUserInput: '看' }));
  expect(c.askedByUser()).toBe(true);
  row(1, 'PLANNER_RESPONSE', '前台');
  await c.onHook(event('Stop'));
  expect(completed).toHaveBeenCalledExactlyOnceWith(expect.any(String),true);
  foreground = false;
  c.takeInjection(event('PreInvocation'));
  registry.applyHook(event('PreInvocation', { conversationId: 'child', rootConversationId: 'a' }));
  row(2, 'PLANNER_RESPONSE', '后台');
  await c.onHook(event('Stop', { fullyIdle: false }));
  // 子代理还在跑，先把派活的话说出来。
  expect(bubble).toHaveBeenCalledExactlyOnceWith({ kind: 'reply', text: '后台' });
  registry.applyHook(event('Stop', { conversationId: 'child', rootConversationId: 'a' }));
  await c.onHook(event('Stop', { fullyIdle: false }));
  expect(bubble).toHaveBeenCalledExactlyOnceWith({ kind: 'reply', text: '后台' });
});

it('refreshes persona after checkpoints and version changes and validates expressions', () => {
  const { c } = ready();
  const pre = event('PreInvocation');
  row(0, 'USER_INPUT', '你好', 'USER_EXPLICIT');
  expect(c.takeInjection(pre)[0]).toHaveProperty('systemMessage.systemMessage');
  expect(create().takeInjection(pre)).toEqual([]);
  row(1, 'CHECKPOINT');
  expect(c.takeInjection(pre)[0]).toHaveProperty('systemMessage.systemMessage');
  expect(c.takeInjection(pre)).toEqual([]);
  writeFileSync(join(dir, 'persona.json'), '{"version":0}');
  expect(create().takeInjection(pre)[0]).toHaveProperty('systemMessage.systemMessage');
  c.say({ kind: 'os', text: '想法', face: 'bad' });
  c.say({ kind: 'say', text: '说话', face: 'happy' });
  expect(chat.mock.calls).toEqual([['cat','想法','os'],['cat','说话','say']]);
  expect(bubble.mock.calls.map(([m]) => m.face)).toEqual([undefined, 'happy']);
  c.say({ kind: 'os', text: '猫'.repeat(30) });
  c.takeInjection(pre);
  c.say({ kind: 'os', text: '同一轮第三条' });
  expect(chat).toHaveBeenCalledTimes(3);
  expect(chat).toHaveBeenLastCalledWith('cat', '猫'.repeat(25), 'os');
  expect(bubble).toHaveBeenCalledTimes(3);
});

it('piggybacks persona and changed state only on real main input, including after compaction', async () => {
  const { c, poll } = ready();
  const pre = event('PreInvocation');
  const note = '[pet-state] 时段：深夜';
  const changed = '[pet-state] 时段：白天';
  const system = (text: string) => ({ systemMessage: { systemMessage: text } });
  const persona = system(MAIN_PERSONA + '\n可用表情：happy');
  petState.mockReturnValue(note);
  expect(c.takeInjection(pre)).toEqual([]);
  expect(petState).not.toHaveBeenCalled();
  c.send('一');
  expect(await poll).toMatchObject({ conversationId: 'a' });
  expect(c.takeInjection({ ...pre, conversationId: 'b' })).toEqual([]);
  expect(c.takeInjection({ ...pre, conversationId: 'child', rootConversationId: 'a' })).toEqual([]);
  expect(c.takeInjection({ ...pre, store: 'cli' })).toEqual([]);
  expect(petState).not.toHaveBeenCalled();
  expect(c.takeInjection(pre)).toEqual([persona, system(note), { userMessage: '一' }]);
  c.send('二');
  expect(c.takeInjection(pre)).toEqual([{ userMessage: '二' }]);
  petState.mockReturnValue(changed);
  const quiet = next(c);
  expect(c.takeInjection(pre)).toEqual([]);
  vi.advanceTimersByTime(25_000);
  expect(await quiet).toBeNull();
  c.send('三');
  expect(c.takeInjection(pre)).toEqual([system(changed), { userMessage: '三' }]);
  row(1, 'CHECKPOINT');
  expect(c.takeInjection(pre)).toEqual([]);
  row(2, 'USER_INPUT', '桌面输入', 'USER_EXPLICIT');
  expect(c.takeInjection(pre)).toEqual([persona, system(changed)]);
  expect(create().takeInjection(pre)).toEqual([]);
});

it('settles a pending Stop before a second knock can hide its delivery and reply', async () => {
  const { c } = ready();
  c.send('用户插话');
  c.takeInjection(event('PreInvocation', { lastUserInput: '同时打字' }));
  row(1, 'USER_INPUT', '用户插话');
  row(2, 'PLANNER_RESPONSE', '插话回复');
  const first = c.onHook(event('Stop'));
  c.takeInjection(event('PreInvocation'));
  row(3, 'PLANNER_RESPONSE', '。');
  await Promise.all([first, c.onHook(event('Stop'))]);
  expect(c.state().delivery).toBe('idle');
  expect(bubble).toHaveBeenCalledExactlyOnceWith({ kind: 'reply', text: '插话回复' });
});

it('recovers an interrupted turn when Antigravity disappears before Stop', () => {
  const { c } = ready();
  c.send('消息');
  c.takeInjection(event('PreInvocation'));
  vi.advanceTimersByTime(35001);
  void next(c);
  expect(c.state().delivery).toBe('failed');
  expect(c.takeInjection(event('PreInvocation'))).not.toContainEqual({ userMessage: '消息' });
});

it('does not treat a wake-up turn as a user request to look at the screen', () => {
  const { c } = ready();
  row(1, 'USER_INPUT', '派个子代理', 'USER_EXPLICIT');
  row(2, 'PLANNER_RESPONSE', '派出去了');
  row(3, 'SYSTEM_MESSAGE', '子代理完成', 'SYSTEM');
  c.takeInjection(event('PreInvocation', { lastUserInput: '派个子代理' }));
  expect(c.askedByUser()).toBe(false);
  row(4, 'USER_INPUT', '帮我看看屏幕', 'USER_EXPLICIT');
  expect(c.askedByUser()).toBe(true);
});

it('waits for the follow-up turn when a message missed the busy one', async () => {
  const { c } = ready();
  registry.applyHook(event('PreToolUse'));
  c.send('插话');
  vi.advanceTimersByTime(20000);
  expect(c.state().delivery).toBe('waiting-busy');
  registry.applyHook(event('Stop'));
  await c.onHook(event('Stop'));
  expect(c.state().delivery).toBe('sending');
  expect(c.takeInjection(event('PreInvocation'))).toContainEqual({ userMessage: '插话' });
});

it('fails a busy message when no follow-up turn picks it up', async () => {
  const { c } = ready();
  registry.applyHook(event('PreToolUse'));
  c.send('插话');
  vi.advanceTimersByTime(20000);
  registry.applyHook(event('Stop'));
  await c.onHook(event('Stop'));
  vi.advanceTimersByTime(20000);
  expect(c.state().delivery).toBe('failed');
});

const pulse = {mode:'low' as const,dnd:false,quiet:false,fullscreen:false,idle:0,interacting:false,mood:'很开心'};
it('delays the unbound reminder until awake and undisturbed, even without a sidecar', () => {
  const c = create();
  for (const block of [{quiet:true},{dnd:true},{interacting:true},{fullscreen:true}]) c.pulse({...pulse,...block});
  expect(bubble).not.toHaveBeenCalled();
  c.pulse(pulse);
  c.pulse(pulse);
  expect(bubble).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({choose:true}));
  expect(c.state().bound).toBeNull();
});
it.each(['ARCHIVED','DELETED'])('invalidates a %s root and opens the selector',async reason=>{
  const {c}=ready();
  c.send('待发');
  await c.onHook(event('Stop',{terminationReason:reason}));
  expect(c.state().bound).toBeNull();
  expect(c.candidates()).toHaveLength(0);
  expect(bubble).toHaveBeenCalledWith(expect.objectContaining({choose:true}));
});
it('piggybacks interactions only on the bound root and never as a user message',async()=>{
  const {c,poll}=ready();
  c.remember('摸了头');
  expect(c.takeInjection(event('PreInvocation',{conversationId:'other'}))).toEqual([]);
  vi.advanceTimersByTime(25000);
  expect(await poll).toBeNull();
  row(1,'USER_INPUT','工作','USER_EXPLICIT');
  const steps=c.takeInjection(event('PreInvocation'));
  expect(steps.every(s=>'systemMessage' in s)).toBe(true);
  expect(JSON.stringify(steps)).toContain('摸了头');
  expect(JSON.stringify(c.takeInjection(event('PreInvocation')))).not.toContain('摸了头');
});
it.each([['low',45,8],['high',15,30]] as const)('limits %s across restarts and midnight',async(mode,minutes,limit)=>{
  vi.setSystemTime(new Date(2026,6,1,8));
  ready();
  for(let i=0;i<limit;i++){
    vi.advanceTimersByTime(minutes*60000);
    const c=create(), poll=next(c);
    c.pulse({...pulse,mode});
    expect(await poll).toMatchObject({conversationId:'a'});
    const steps=c.takeInjection(event('PreInvocation'));
    expect(steps.every(s=>'systemMessage' in s)).toBe(true);
    expect(JSON.stringify(steps)).toContain('很开心');
    expect(c.askedByUser()).toBe(false);
    expect(c.takeInjection(event('PreInvocation'))).toEqual([]);
  }
  vi.advanceTimersByTime(minutes*60000);
  const c=create(),poll=next(c);
  c.pulse({...pulse,mode});
  vi.advanceTimersByTime(25000);
  expect(await poll).toBeNull();
  vi.setSystemTime(new Date(2026,6,2,0,1));
  const tomorrow=next(c);
  c.pulse({...pulse,mode});
  expect(await tomorrow).toMatchObject({conversationId:'a'});
});
it('skips suppressed opportunities and respects the minimum interval',async()=>{
  const {c}=ready();
  vi.advanceTimersByTime(45*60000-1);
  let poll=next(c);
  c.pulse(pulse);
  vi.advanceTimersByTime(1);
  for(const block of [{mode:'off' as const},{dnd:true},{quiet:true},{interacting:true},{fullscreen:true},{idle:1800}]){
    c.pulse({...pulse,...block});
  }
  registry.applyHook(event('PreInvocation'));
  c.pulse(pulse);
  vi.advanceTimersByTime(25000);
  expect(await poll).toBeNull();
  registry.applyHook(event('Stop'));
  poll=next(c);
  c.pulse(pulse);
  expect(await poll).toMatchObject({conversationId:'a'});
});

it('reports the sidecar leaving only when its connection drops or goes silent',async()=>{
  const c=create(),first=new AbortController();
  const poll=c.nextKnock(first.signal);
  expect(connection.mock.calls).toEqual([[true]]);
  vi.advanceTimersByTime(25000);
  expect(await poll).toBeNull();
  first.abort();
  expect(connection.mock.calls).toEqual([[true]]);
  const second=new AbortController();
  void c.nextKnock(second.signal);
  second.abort();
  expect(connection.mock.calls).toEqual([[true],[true],[false]]);
  void next(c);
  vi.advanceTimersByTime(35000);
  expect(connection.mock.lastCall).toEqual([false]);
});

it('lets two Antigravity processes wait side by side and leaves with the last one',async()=>{
  const c=create(),stops=[new AbortController(),new AbortController()];
  c.bind('a');
  const settled=vi.fn();
  const older=c.nextKnock(stops[0].signal),newer=c.nextKnock(stops[1].signal);
  void older.then(settled);
  c.send('你好');
  expect(await newer).toMatchObject({conversationId:'a'});
  expect(settled).not.toHaveBeenCalled();
  void c.nextKnock(stops[1].signal);
  stops[1].abort();
  expect(connection).not.toHaveBeenCalledWith(false);
  stops[0].abort();
  expect(await older).toBeNull();
  expect(connection.mock.lastCall).toEqual([false]);
});
