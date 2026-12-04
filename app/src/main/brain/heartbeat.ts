import type {
  BrainIssueContext,
  ChatEntry,
  ForegroundInfo,
  HeartbeatPayload,
  Mood,
  ScreenWatch,
  Settings,
} from '../../shared/types.js';
import type { PromptBlock } from '../acp/manager.js';
import type { ScreenContext } from '../screen-context.js';
import { explainBrainIssue } from './issues.js';

export type { HeartbeatPayload, PromptBlock };

export interface HeartbeatPromptInput {
  moodSummary: string;
  mood: Mood;
  hour: number;
  fg: ForegroundInfo | null;
  mode: ScreenWatch;
  events: string[];
  hasImage: boolean;
}

export interface HeartbeatBrainClient {
  ensureBrain(persona: string, modelId?: string): Promise<string>;
  askBrain(text: string, onChunk: (s: string) => void): Promise<void>;
  askBrainBlocks(blocks: PromptBlock[], onChunk: (s: string) => void): Promise<void>;
}

export interface BrainRunnerDeps {
  getAcp: () => HeartbeatBrainClient;
  screen: Pick<
    ScreenContext,
    'foreground' | 'isBlocked' | 'doNotDisturb' | 'maybeCapture'
  >;
  getSettings: () => Settings | undefined;
  getPersona: () => string;
  onBrainChunk: (chunk: string, done: boolean) => void;
  onSpeech: (chunk: string, done: boolean) => void;
  onBrainIssue?: (context: BrainIssueContext, message: string) => void;
  onChatEntry?: (entry: ChatEntry) => void | Promise<void>;
  now?: () => Date;
  onError?: (kind: 'ask' | 'heartbeat', err: unknown) => void;
}

export interface BrainRunner {
  ask(text: string): Promise<void>;
  heartbeat(payload: HeartbeatPayload): Promise<'sent' | 'dropped' | 'error'>;
  reportStderrIssue(message: string): void;
}

interface ActiveBrainTurn {
  kind: 'ask' | 'heartbeat';
  issue?: string;
}

const MAX_RECENT_EVENTS = 5;

function normalizeHour(hour: number): number {
  if (!Number.isFinite(hour)) return 0;
  return ((Math.floor(hour) % 24) + 24) % 24;
}

function formatTimeOfDay(hour: number): string {
  if (hour < 6) return '凌晨';
  if (hour < 9) return '早上';
  if (hour < 12) return '上午';
  if (hour < 14) return '中午';
  if (hour < 18) return '下午';
  if (hour < 22) return '晚上';
  return '深夜';
}

function formatScreenLine(
  fg: ForegroundInfo | null,
  mode: ScreenWatch,
  hasImage: boolean,
): string {
  if (mode === 'off' || (mode === 'summon' && !hasImage)) {
    return '屏幕：现在看不到屏幕';
  }
  if (!fg) {
    return hasImage
      ? '屏幕：前台窗口未知（附当前屏幕截图）'
      : '屏幕：现在看不到屏幕';
  }
  const label =
    fg.app && fg.title
      ? `${fg.app} - ${fg.title}`
      : fg.app || fg.title || '未知窗口';
  return hasImage ? `屏幕：${label}（附当前屏幕截图）` : `屏幕：${label}`;
}

export function buildHeartbeatPrompt(input: HeartbeatPromptInput): string {
  const hour = normalizeHour(input.hour);
  const { boredom, curiosity, energy, affection } = input.mood;
  const moodLine = `情绪：${input.moodSummary}（无聊 ${Math.round(boredom)}，好奇 ${Math.round(curiosity)}，精力 ${Math.round(energy)}，亲近 ${Math.round(affection)}）`;
  const timeLine = `时间：${formatTimeOfDay(hour)}（${hour}点）`;
  const screenLine = formatScreenLine(input.fg, input.mode, input.hasImage);

  const recent = input.events
    .filter((e): e is string => typeof e === 'string')
    .map((e) => e.trim())
    .filter((e) => e.length > 0)
    .slice(-MAX_RECENT_EVENTS);

  const eventsBlock =
    recent.length === 0
      ? '最近事件：无'
      : `最近事件：\n${recent.map((e) => `- ${e}`).join('\n')}`;

  return [
    '【心跳】',
    moodLine,
    timeLine,
    screenLine,
    eventsBlock,
    '想说就说一两句，不想打扰就只做表演或什么都不做。',
  ].join('\n');
}

export class BrainTurnQueue {
  private chain: Promise<void> = Promise.resolve();

  enqueue<T>(task: () => Promise<T>): Promise<T> {
    const next = this.chain.then(task, task);
    this.chain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }
}

export function createBrainRunner(deps: BrainRunnerDeps): BrainRunner {
  const brainTurnChain = new BrainTurnQueue();
  let activeTurn: ActiveBrainTurn | undefined;
  const reportIssue = (message: string): void => {
    if (activeTurn?.issue === message) return;
    if (activeTurn) activeTurn.issue = message;
    deps.onBrainIssue?.(activeTurn?.kind ?? 'stderr', message);
  };
  const nowMs = (): number => (deps.now ? deps.now().getTime() : Date.now());
  const recordChat = async (
    role: ChatEntry['role'],
    kind: ChatEntry['kind'],
    rawText: string,
  ): Promise<void> => {
    if (!deps.onChatEntry) return;
    const text = rawText.trim();
    if (!text) return;
    try {
      await deps.onChatEntry({ ts: nowMs(), role, kind, text });
    } catch {
      // Never break brain replies when history persistence fails.
    }
  };

  return {
    reportStderrIssue: reportIssue,

    ask(text: string): Promise<void> {
      if (typeof text !== 'string' || !text.trim()) {
        return Promise.resolve();
      }
      return brainTurnChain.enqueue(async () => {
        await recordChat('user', 'chat', text);
        const acp = deps.getAcp();
        const model = deps.getSettings()?.brainModel;
        const turn: ActiveBrainTurn = { kind: 'ask' };
        activeTurn = turn;
        let reply = '';
        try {
          await acp.ensureBrain(deps.getPersona(), model);
          await acp.askBrain(text, (chunk) => {
            if (turn.issue) return;
            reply += chunk;
            deps.onBrainChunk(chunk, false);
          });
          if (turn.issue) return;
          deps.onBrainChunk('', true);
          await recordChat('cat', 'chat', reply);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          deps.onError?.('ask', err);
          const issue = explainBrainIssue(msg) ?? turn.issue;
          if (issue) {
            reportIssue(issue);
            return;
          }
          const errorText = `（出错了：${msg}）`;
          deps.onBrainChunk(errorText, true);
          await recordChat(
            'cat',
            'chat',
            reply.trim() ? `${reply}${errorText}` : errorText,
          );
        } finally {
          activeTurn = undefined;
        }
      });
    },

    heartbeat(payload: HeartbeatPayload): Promise<'sent' | 'dropped' | 'error'> {
      return brainTurnChain.enqueue(async () => {
        const settings = deps.getSettings();
        if (!settings) return 'dropped';

        const fg =
          payload.reason === 'summon' && settings.screenWatch === 'off'
            ? null
            : await deps.screen.foreground();

        if (
          payload.reason === 'heartbeat' &&
          deps.screen.doNotDisturb(fg, settings, payload.interacting)
        ) {
          return 'dropped';
        }

        const blocked = deps.screen.isBlocked(fg, settings);
        const captureBuf = blocked
          ? null
          : await deps.screen.maybeCapture(settings, payload.reason, fg);
        const hasImage = Boolean(captureBuf && captureBuf.length > 0);

        const effectiveMode: ScreenWatch = blocked ? 'off' : settings.screenWatch;
        const visibleFg: ForegroundInfo | null =
          effectiveMode === 'off' || (effectiveMode === 'summon' && !hasImage)
            ? null
            : fg;

        const now = deps.now ? deps.now() : new Date();
        const promptText = buildHeartbeatPrompt({
          moodSummary: payload.moodSummary,
          mood: payload.mood,
          hour: now.getHours(),
          fg: visibleFg,
          mode: effectiveMode,
          events: Array.isArray(payload.events) ? payload.events : [],
          hasImage,
        });

        const blocks: PromptBlock[] = [{ type: 'text', text: promptText }];
        if (hasImage && captureBuf) {
          blocks.push({
            type: 'image',
            mimeType: 'image/png',
            data: captureBuf.toString('base64'),
          });
        }

        const acp = deps.getAcp();
        const entryKind: ChatEntry['kind'] =
          payload.reason === 'summon' ? 'summon' : 'heartbeat';
        const turn: ActiveBrainTurn = { kind: 'heartbeat' };
        activeTurn = turn;
        let emitted = false;
        let reply = '';
        try {
          await acp.ensureBrain(deps.getPersona(), settings.brainModel);
          await acp.askBrainBlocks(blocks, (chunk) => {
            if (turn.issue) return;
            emitted = true;
            reply += chunk;
            deps.onSpeech(chunk, false);
          });
          if (turn.issue) return 'error';
          deps.onSpeech('', true);
          await recordChat('cat', entryKind, reply);
          return 'sent';
        } catch (err) {
          deps.onError?.('heartbeat', err);
          const issue = explainBrainIssue(err instanceof Error ? err.message : String(err)) ?? turn.issue;
          if (issue) {
            reportIssue(issue);
          } else if (emitted) {
            deps.onSpeech('', true);
          }
          return 'error';
        } finally {
          activeTurn = undefined;
        }
      });
    },
  };
}
