import { Chatter, type Pulse } from './chatter.js';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { NICKNAME_MAX, type BridgeEvent, type MainBubble, type MainState } from '../../shared/types.js';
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
  /** The plugin's sidecar connected, or its connection went away. */
  connection?(up: boolean): void;
  savedChanged?():void;
  bubble(message: MainBubble): void;
  chat(role: 'user' | 'cat', text: string, kind?: 'say' | 'os'): void;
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
  private prompted = false;
  private readonly chatter: Chatter;
  private heartbeat?: string;
  private events: string[] = [];
  private bound: MainBinding | null;
  private onlineUntil = 0;
  private expires?: NodeJS.Timeout;
  /** One per Antigravity process. The newest takes the next knock. */
  private polls: ((job: Knock | null) => void)[] = [];
  private knock?: Knock & { sent: boolean; timer: NodeJS.Timeout; busy: boolean };
  private turn?: Turn;
  private reading?: Turn;
  private userInputSeq = 0;
  private seenStep?: number;
  private watchingSince = 0;

  private baseline() {
    this.watchingSince = Date.now();
    const file = this.bound && this.deps.registry.getTranscriptPath(this.bound.conversationId);
    this.seenStep = file ? turnBoundary(file).lastStep : undefined;
  }

  private observeInput(step: number, lastStep: number, createdAt = 0) {
    // On restart the registry may not know the transcript until its first hook.
    const fresh = this.seenStep === undefined ? createdAt > this.watchingSince : step > this.seenStep;
    this.seenStep = Math.max(this.seenStep ?? -1, lastStep);
    if (fresh) {
      this.userInputSeq++;
      this.deps.changed();
    }
  }

  constructor(private deps: Dependencies) {
    this.binding = new MainSessionBinding(join(deps.dir, 'main-session.json'));
    this.outbox = new Outbox({ file: join(deps.dir, 'outbox.json') });
    this.personaFile = join(deps.dir, 'persona.json');
    this.chatter = new Chatter(join(deps.dir, 'chatter.json'));
    this.bound = this.binding.get();
    this.baseline();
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
    return { userInputSeq: this.userInputSeq, bound: this.bound, online: Date.now() < this.onlineUntil, failedId,
      delivery: failedId ? 'failed' : this.knock?.busy ? 'waiting-busy' : items.length ? 'sending' : 'idle' };
  }

  candidates() {
    return this.binding.list().map(b=>({id:b.conversationId,title:b.title,updatedAt:b.boundAt}));
  }

  editSaved(id:string,title?:string) {
    if(title!==undefined && (typeof title!=='string' || !title.trim() || title.length>NICKNAME_MAX || /[\x00-\x1f]/.test(title)))return;
    if(title===undefined && id===this.bound?.conversationId)return this.bind(null,undefined,id);
    this.binding.edit(id,title?.trim());
    if(id===this.bound?.conversationId && title)this.bound.title=title.trim();
    this.deps.changed();
    this.deps.savedChanged?.();
  }

  select(id:string|null) {
    if(id===null || this.candidates().some(item=>item.id===id))this.bind(id);
  }

  bind(id:string|null,nickname?:string,remove?:string) {
    if(id===(this.bound?.conversationId??null)){
      if(id && nickname)this.editSaved(id,nickname);
      return;
    }
    const saved=this.candidates().find(item=>item.id===id);
    const live=id && this.deps.registry.get(id);
    if(live && (live.parentId || live.source!=='desktop'))return;
    if(id!==null && !live && !saved)return;
    const title=nickname || saved?.title || (live && live.title) || '未命名会话';
    this.failPending();
    this.turn = this.reading = undefined;
    writeJson(this.personaFile, null);
    this.prompted = true;
    this.events = [];
    this.binding.set(id ? { conversationId:id,title } : null,remove);
    this.bound = this.binding.get();
    this.baseline();
    this.failPending();
    this.deps.registry.setMain(id);
    this.deps.changed();
    this.deps.savedChanged?.();
  }

  prompt(allowed:boolean) {
    if (!allowed || this.bound || this.prompted) return;
    this.prompted = true;
    this.deps.bubble({kind:'say',text:'请在桌面端输入 /kimine 绑定',choose:true});
  }

  remember(event:string) {
    if (!this.bound || typeof event!=='string' || !event.trim()) return;
    this.events.push(event.slice(0,120));
    if(this.events.length>12)this.events.shift();
  }

  pulse(p:Pulse) {
    this.prompt(!p.dnd && !p.fullscreen && !p.quiet && !p.interacting);
    if (!this.bound || !this.polls.length || this.knock || this.turn || this.reading || this.pending().length ||
        this.deps.registry.hasRunningChildren(this.bound.conversationId) ||
        ['thinking','working','waiting','maybe-waiting'].includes(this.deps.registry.aggregate())) return;
    const now=Date.now();
    if (!this.chatter.reserve(p,now)) return;
    this.heartbeat='[pet] 心跳，'+new Date(now).toLocaleString('zh-CN')+'，心情：'+p.mood+
      '。没有用户消息时可以用 kimine_say 说一句，正文只回「。」。';
    this.schedule('');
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
    const poll = this.polls.at(-1);
    if (!poll || !this.knock || this.knock.sent) return;
    const { id, conversationId } = this.knock;
    this.knock.sent = true;
    poll({ id, conversationId });
  }

  nextKnock(signal: AbortSignal): Promise<Knock | null> {
    if (signal.aborted) return Promise.resolve(null);
    this.onlineUntil = Date.now() + 35000;
    this.deps.connection?.(true);
    clearTimeout(this.expires);
    this.expires = setTimeout(() => {
      this.deps.connection?.(false);
      if (this.knock) this.failQueued(OFFLINE);
      if (this.turn?.items.length) {
        const ids = this.turn.items.map(i => i.id);
        this.turn = undefined;
        this.fail(ids, '没送到，请核对主会话后再重试');
      }
      this.deps.changed();
    }, 35000);
    this.expires.unref();
    this.deps.changed();
    return new Promise(resolve => {
      const close = () => finish(null);
      const dropped = () => {
        close();
        if (!this.polls.length) this.deps.connection?.(false);
      };
      const timer = setTimeout(close, 25000);
      timer.unref();
      const finish = (result: Knock | null) => {
        signal.removeEventListener('abort', dropped);
        clearTimeout(timer);
        this.polls = this.polls.filter(poll => poll !== finish);
        resolve(result);
      };
      signal.addEventListener('abort', dropped, { once: true });
      this.polls.push(finish);
      this.dispatch();
    });
  }

  knockResult(r: { id: string; ok: boolean; error?: string }) {
    if (this.knock?.id !== r.id || r.ok) return;
    const ids=this.pending().filter(i=>i.state==='queued').map(i=>i.id);
    this.clearKnock();
    this.outbox.fail(ids);
    this.deps.changed();
    this.deps.bubble({kind:'notice',text:'没送到，请重新绑定会话',choose:true,retryId:ids[0]});
  }

  private clearKnock() {
    clearTimeout(this.knock?.timer);
    this.knock = undefined;
    this.heartbeat = undefined;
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
    if (file) this.observeInput(boundary.explicitStep, boundary.lastStep, boundary.explicitAt);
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
    if (!this.heartbeat && !boundary.hasNewInput && !this.pending().some(item => item.state === 'queued')) return [];
    const steps = this.contextSteps(e.conversationId, boundary);
    if (this.heartbeat) {
      steps.push({systemMessage:{systemMessage:this.heartbeat}});
      this.clearKnock();
    }
    if (this.events.length) {
      steps.push({systemMessage:{systemMessage:'[pet] 刚才的互动：'+this.events.splice(0).join('；')}});
    }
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
    if (/archiv|delet|归档|删除/i.test(e.terminationReason ?? '')) {
      this.editSaved(e.conversationId);
      this.deps.registry.remove(e.conversationId);
      this.deps.bubble({kind:'notice',text:'主会话已归档或删除，请重新选择',choose:true});
      return;
    }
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
    // A user can interject after PreInvocation while a tool is still running.
    this.observeInput(read.explicitStep, read.lastStep);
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
    // Desktop input may already have been written before PreInvocation.
    const desktopInput = !turn.items.length && turn.asked;
    if (turn.items.length || read.userTexts.length || desktopInput) {
      this.deps.completed?.(confirmed[0] ?? randomUUID(),
        !cancelled && read.hasBody && !!(confirmed.length || read.userTexts.length || desktopInput));
    }
    this.outbox.confirm(confirmed);
    this.outbox.fail(failed);
    this.deps.changed();
    if (!cancelled && read.reply && (turn.file || read.userTexts.length) &&
      (turn.items.length || !await this.deps.foreground())
      && this.bound === target) {
      this.deps.chat('cat', read.reply);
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
    this.deps.chat('cat',text,m.kind);
    this.deps.bubble({ kind: m.kind, text, face });
  }

  async look() {
    const target = this.bound;
    const denied = { ok: false as const, reason: '请先在桌面端输入 /kimine 绑定' };
    if (!target) return denied;
    const result = await this.deps.look();
    return this.bound === target ? result : denied;
  }
}
