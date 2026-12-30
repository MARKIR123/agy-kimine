import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type { BridgeEvent, MainBubble, MainState, SessionView } from '../../shared/types.js';
import type { SessionRegistry } from '../registry.js';
import type { Knock, MainHandlers, PetSpeech } from '../state-server.js';
import { readTurnDetails, turnBoundary } from '../transcript.js';
import { MainSessionBinding, readJson, writeJson, type MainBinding } from './binding.js';
import { Outbox, type InjectStep, type OutItem } from './outbox.js';
import { MAIN_PERSONA, PERSONA_VERSION } from './persona.js';

interface Dependencies {
  dir: string;
  registry: SessionRegistry;
  changed(): void;
  bubble(message: MainBubble): void;
  chat(role: 'user' | 'cat', text: string): void;
  foreground(): Promise<boolean>;
  faces(): string[];
  petState(): string | null;
  completed?(id:string,valid:boolean):void;
  look: MainHandlers['look'];
}

interface Turn {
  file: string;
  after: number;
  items: OutItem[];
  asked: boolean;
  thoughts: number;
  started: number;
  invocation?: number;
  snapshot?: Awaited<ReturnType<typeof readTurnDetails>>;
}

const OFFLINE = 'Antigravity 没开，或者插件没装好';

export class MainSessionController implements MainHandlers {
  private readonly binding: MainSessionBinding;
  private readonly outbox: Outbox;
  private readonly personaFile: string;
  private readonly promptFile: string;
  private bound: MainBinding | null;
  private onlineUntil = 0;
  private expires?: NodeJS.Timeout;
  private poll?: (job: Knock | null) => void;
  private knock?: Knock & { sent: boolean; timer: NodeJS.Timeout; busy: boolean };
  private turn?: Turn;
  private reading?: Turn;

  constructor(private deps: Dependencies) {
    this.binding = new MainSessionBinding(join(deps.dir, 'main-session.json'));
    this.outbox = new Outbox({ file: join(deps.dir, 'outbox.json') });
    this.personaFile = join(deps.dir, 'persona.json');
    this.promptFile = join(deps.dir, 'main-prompt.json');
    this.bound = this.binding.get();
    // 重启时无法确定旧的敲门是否生效，保留原文并等用户重试。
    this.failPending();
    deps.registry.setMain(this.bound?.conversationId ?? null);
  }

  private pending() {
    return this.bound ? this.outbox.pending(this.bound.conversationId) : [];
  }

  private failPending() {
    this.outbox.fail(this.pending().filter(i => i.state !== 'failed').map(i => i.id));
    this.clearKnock();
  }

  state(): MainState {
    const items = this.pending();
    const failedId = items.find(i => i.state === 'failed')?.id;
    return { bound: this.bound, online: Date.now() < this.onlineUntil, failedId,
      delivery: failedId ? 'failed' : this.knock?.busy ? 'waiting-busy' : items.length ? 'sending' : 'idle' };
  }

  candidates(): SessionView[] {
    const roots = this.deps.registry.desktopRoots();
    const b = this.bound;
    if (b && !this.deps.registry.get(b.conversationId)) {
      // 重启后主会话可能还没产生新事件，菜单仍应能看到当前选择。
      roots.push({ id: b.conversationId, source: 'desktop', title: b.title, status: 'idle', label: '',
        startedAt: b.boundAt, updatedAt: b.boundAt, unread: false, commandable: false });
      roots.sort((a, b) => b.updatedAt - a.updatedAt);
    }
    return roots;
  }

  bind(id: string | null) {
    if (id === (this.bound?.conversationId ?? null)) return;
    const target = this.candidates().find(s => s.id === id);
    if (id !== null && !target) return;
    this.failPending();
    this.turn = this.reading = undefined;
    writeJson(this.personaFile, null);
    writeJson(this.promptFile, true);
    this.binding.set(target ? { conversationId: target.id, title: target.title } : null);
    this.bound = this.binding.get();
    this.failPending();
    this.deps.registry.setMain(id);
    this.deps.changed();
  }

  send(text: string) {
    if (!this.bound || typeof text !== 'string' || !text.trim()) return;
    const item = this.outbox.enqueue(this.bound.conversationId, 'user', text);
    this.deps.chat('user', text);
    this.schedule(item.id);
  }

  retry(itemId: string) {
    if (!this.pending().some(i => i.id === itemId && i.state === 'failed')) return;
    this.outbox.retry(itemId);
    this.schedule(itemId);
  }

  private schedule(id: string) {
    if (!this.state().online) {
      this.fail([id], OFFLINE);
      return;
    }
    if (!this.knock) {
      this.knock = { id: randomUUID(), conversationId: this.bound!.conversationId, sent: false, busy: false,
        timer: this.startTimeout() };
    }
    this.dispatch();
    this.deps.changed();
  }

  private startTimeout() {
    const timer = setTimeout(() => this.checkTimeout(), 20000);
    timer.unref();
    return timer;
  }

  private dispatch() {
    if (!this.poll || !this.knock || this.knock.sent) return;
    const { id, conversationId } = this.knock;
    this.knock.sent = true;
    this.poll({ id, conversationId });
  }

  nextKnock(signal: AbortSignal): Promise<Knock | null> {
    if (signal.aborted) return Promise.resolve(null);
    this.onlineUntil = Date.now() + 35000;
    clearTimeout(this.expires);
    this.expires = setTimeout(() => {
      if (this.knock) this.failQueued(OFFLINE);
      if (this.turn?.items.length) {
        const ids = this.turn.items.map(i => i.id);
        this.turn = undefined;
        this.fail(ids, '没送到，请核对主会话后再重试');
      }
      this.deps.changed();
    }, 35000);
    this.expires.unref();
    if (!this.bound && !readJson(this.promptFile)) {
      writeJson(this.promptFile, true);
      this.deps.bubble({ kind: 'say', text: '选个主会话嘛' });
    }
    this.deps.changed();
    this.poll?.(null);
    return new Promise(resolve => {
      const close = () => finish(null);
      const timer = setTimeout(close, 25000);
      timer.unref();
      const finish = (result: Knock | null) => {
        signal.removeEventListener('abort', close);
        clearTimeout(timer);
        this.poll = undefined;
        resolve(result);
      };
      signal.addEventListener('abort', close, { once: true });
      this.poll = finish;
      this.dispatch();
    });
  }

  knockResult(r: { id: string; ok: boolean; error?: string }) {
    if (this.knock?.id === r.id && !r.ok) this.failQueued('没送到，请重新选择主会话或重试');
  }

  private clearKnock() {
    clearTimeout(this.knock?.timer);
    this.knock = undefined;
  }

  private checkTimeout() {
    if (!this.knock) return;
    const status = this.deps.registry.get(this.knock.conversationId)?.status;
    if (status && ['working','thinking','waiting','maybe-waiting'].includes(status)) {
      this.knock.busy = true;
      this.deps.bubble({ kind: 'notice', text: '等她忙完手上这步' });
      this.deps.changed();
    } else this.failQueued('没送到');
  }

  private failQueued(message: string) {
    this.clearKnock();
    this.fail(this.pending().filter(i => i.state === 'queued').map(i => i.id), message);
  }

  private fail(ids: string[], text: string) {
    this.outbox.fail(ids);
    this.deps.changed();
    if (ids.length) this.deps.bubble({ kind: 'notice', text, retryId: ids[0] });
  }

  private matches(e: BridgeEvent) {
    return this.bound && e.conversationId === this.bound.conversationId && e.store !== 'cli'
      && (e.rootConversationId === undefined || e.rootConversationId === e.conversationId)
      && !this.deps.registry.get(e.conversationId)?.parentId;
  }

  takeInjection(e: BridgeEvent): InjectStep[] {
    if (e.ev !== 'PreInvocation' || !this.matches(e)) return [];
    const file = e.transcriptPath ?? this.deps.registry.getTranscriptPath(e.conversationId) ?? '';
    // 新敲门可能紧跟上一轮 Stop，先固定上一轮可读的范围。
    const boundary = turnBoundary(file, this.reading?.after);
    if (this.reading) {
      this.reading.snapshot = boundary.previous;
      this.reading = undefined;
    }
    if (!this.turn) {
      this.turn = { file, after: boundary.lastStep, items: [], thoughts: 0, started: e.t,
        asked: boundary.hasNewInput, invocation: e.invocationNum };
    }
    const turn = this.turn;
    turn.asked ||= boundary.hasNewInput;
    turn.file ||= file;
    turn.invocation = e.invocationNum ?? turn.invocation;
    if (!this.state().online && this.knock) this.failQueued(OFFLINE);
    // 只随现有用户输入或待发消息附带，不为状态变化安排新一轮敲门。
    if (!boundary.hasNewInput && !this.pending().some(item => item.state === 'queued')) return [];
    const steps = this.contextSteps(e.conversationId, boundary);
    const { ids, steps: queued } = this.outbox.take(e.conversationId);
    if (ids.length) {
      turn.items.push(...this.pending().filter(i => ids.includes(i.id)));
      turn.asked ||= queued.some(s => 'userMessage' in s);
      this.clearKnock();
      this.deps.changed();
    }
    return [...steps, ...queued];
  }

  private contextSteps(conversationId: string, boundary: ReturnType<typeof turnBoundary>): InjectStep[] {
    const previous = readJson(this.personaFile);
    const refresh = previous?.conversationId !== conversationId || previous.version !== PERSONA_VERSION ||
      boundary.checkpoint > previous.step;
    const note = this.deps.petState();
    const steps: InjectStep[] = [];
    if (refresh) {
      steps.push({ systemMessage: { systemMessage: MAIN_PERSONA + '\n可用表情：' + this.deps.faces().join('、') } });
    }
    if (note && (refresh || previous.note !== note)) {
      steps.push({ systemMessage: { systemMessage: note } });
    }
    if (steps.length) {
      writeJson(this.personaFile, { conversationId, version: PERSONA_VERSION, step: boundary.lastStep, note });
    }
    return steps;
  }

  askedByUser() {
    const turn = this.turn;
    if (!turn) return false;
    // 钩子的 lastUserInput 会一直保留上一句话，不能说明这一轮由用户发起，只看记录里的新输入。
    turn.asked ||= Boolean(turnBoundary(turn.file, turn.after).previous?.userTexts.length);
    return turn.asked;
  }

  async onHook(e: BridgeEvent) {
    if (e.ev !== 'Stop' || !this.matches(e)) return;
    // 子代理还在跑也先把这一轮的话说出来，它们回来后会另开一轮。
    // 忙时的敲门可能没赶上这一轮，Antigravity 会接着开新一轮来接，所以重新计时，不当场判失败。
    if (this.knock?.busy) {
      this.knock.busy = false;
      clearTimeout(this.knock.timer);
      this.knock.timer = this.startTimeout();
      this.deps.changed();
    }
    const turn = this.turn;
    if (!turn || e.t < turn.started || (e.invocationNum !== undefined && turn.invocation !== undefined
      && e.invocationNum < turn.invocation)) return;
    this.turn = undefined;
    this.reading = turn;
    const target = this.bound;
    const file = turn.file || e.transcriptPath || '';
    const cancelled = /cancel|abort|interrupt/i.test(e.terminationReason ?? '');
    const deadline = Date.now() + 1500;
    let read = await readTurnDetails(file, turn.after);
    while (this.reading === turn && !cancelled && !read.hasBody && Date.now() + 100 <= deadline) {
      await new Promise(resolve => setTimeout(resolve, 100));
      if (this.turn || this.reading !== turn) break;
      read = await readTurnDetails(file, turn.after);
    }
    if (!this.matches(e) || this.bound !== target) return;
    if (this.reading === turn) this.reading = undefined;
    read = turn.snapshot ?? read;
    // 每条注入记录只能核销一条待发消息，用户在桌面端输入的同文消息不参与。
    const confirmed: string[] = [], failed: string[] = [];
    for (const item of turn.items) {
      const index = read.injected.indexOf(item.text);
      if (index < 0) failed.push(item.id);
      else {
        read.injected.splice(index, 1);
        confirmed.push(item.id);
      }
    }
    // One Stop per turn, independent of the number of speech bubbles and
    // whether the answer was already visible in the foreground editor.
    if(turn.items.length || read.userTexts.length){
      this.deps.completed?.(confirmed[0] ?? randomUUID(),
        !cancelled && read.hasBody && !!(confirmed.length || read.userTexts.length));
    }
    this.outbox.confirm(confirmed);
    this.outbox.fail(failed);
    this.deps.changed();
    if (!cancelled && read.reply && (turn.file || read.userTexts.length) &&
      (turn.items.length || !await this.deps.foreground())
      && this.bound === target) {
      if (turn.items.length) this.deps.chat('cat', read.reply);
      this.deps.bubble({ kind: 'reply', text: read.reply });
    }
    if (failed.length && this.bound === target) {
      this.deps.bubble({ kind: 'notice', text: '没送到', retryId: failed[0] });
    }
  }

  say(m: PetSpeech) {
    if (!this.bound) return;
    if (m.kind === 'os' && this.turn && this.turn.thoughts++ >= 2) return;
    const text = m.kind === 'os' ? Array.from(m.text).slice(0, 25).join('') : m.text;
    const face = m.face && this.deps.faces().includes(m.face) ? m.face : undefined;
    this.deps.bubble({ kind: m.kind, text, face });
  }

  async look() {
    const target = this.bound;
    const denied = { ok: false as const, reason: '请先选择主会话' };
    if (!target) return denied;
    const result = await this.deps.look();
    return this.bound === target ? result : denied;
  }
}
