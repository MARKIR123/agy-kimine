import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import type {
  BrainHttpHandlers,
  MemoryItem,
  MemoryKind,
  MemoryRecallQuery,
  MemoryWriteResult,
  PerformCatalog,
  ProgressView,
  Proposal,
  SessionView,
} from '../../shared/types.js';
import type {
  MemoryStore,
  RememberRejectReason,
  UpdateRejectReason,
} from '../memory-store.js';
import type { SessionRegistry } from '../registry.js';
import { readTranscriptTail } from '../transcript.js';

export interface BrainAcpClient {
  send(id: string, text: string): Promise<void>;
  newHosted(cwd: string, text: string): Promise<string>;
}

export interface BrainToolsDeps {
  registry: Pick<SessionRegistry, 'visible' | 'get' | 'getTranscriptPath'>;
  acp: BrainAcpClient;
  readTranscript?: typeof readTranscriptTail;
  perform?: BrainHttpHandlers['perform'];
  getPerformCatalog?: BrainHttpHandlers['getPerformCatalog'];
  memory?: MemoryStore;
  onMemoryWrite?: (revision: number) => void;
}

const MEMORY_RECALL_LIMIT = 20;

function formatMemoryRejectReason(
  reason: RememberRejectReason | UpdateRejectReason,
): string {
  switch (reason) {
    case 'sensitive':
      return '这个不能记';
    case 'empty':
      return '内容不能为空';
    case 'duplicate':
      return '已经记过这条了';
    case 'not_found':
      return '找不到这条记忆';
  }
}

export function formatPerformAppendix(catalog: PerformCatalog): string {
  return [
    '【表演工具】',
    `emote：${catalog.faces.join('、') || '暂无可用表情'}`,
    `pose：${catalog.poses.join('、') || '暂无可用姿势'}`,
    'move：home、left、right、toward_cursor',
    'set_mood：调整无聊、好奇、精力和亲近，每项增量为 -30 到 30。',
  ].join('\n');
}

interface ProposalQueueEvents {
  change: [proposals: Proposal[]];
}

function cloneProposal(p: Proposal): Proposal {
  return { ...p };
}

export class ProposalQueue extends EventEmitter<ProposalQueueEvents> {
  private readonly acp: BrainAcpClient;
  private readonly items = new Map<string, Proposal>();

  constructor(acp: BrainAcpClient) {
    super();
    this.acp = acp;
  }

  list(): Proposal[] {
    return Array.from(this.items.values(), cloneProposal);
  }

  enqueue(proposal: Proposal): Proposal {
    const stored = cloneProposal(proposal);
    this.items.set(stored.id, stored);
    this.emit('change', this.list());
    return cloneProposal(stored);
  }

  async accept(id: string): Promise<void> {
    const proposal = this.items.get(id);
    if (!proposal) {
      throw new Error(`找不到提议：${id}`);
    }

    this.items.delete(id);
    this.emit('change', this.list());

    if (proposal.kind === 'send') {
      if (!proposal.targetId) {
        throw new Error(`提议 ${id} 缺少目标对话 ID`);
      }
      await this.acp.send(proposal.targetId, proposal.text);
      return;
    }

    if (proposal.kind === 'new') {
      if (!proposal.cwd) {
        throw new Error(`提议 ${id} 缺少工作目录`);
      }
      await this.acp.newHosted(proposal.cwd, proposal.text);
      return;
    }
  }

  reject(id: string): void {
    if (!this.items.delete(id)) {
      return;
    }
    this.emit('change', this.list());
  }
}

export function createBrainHandlers(
  deps: BrainToolsDeps,
): BrainHttpHandlers & { proposals: ProposalQueue } {
  const { registry, acp, memory } = deps;
  const readTranscript = deps.readTranscript ?? readTranscriptTail;
  const proposals = new ProposalQueue(acp);

  function listSessions(): SessionView[] {
    return registry
      .visible()
      .shown.filter((session) => session.source !== 'brain');
  }

  async function readProgress(id: string): Promise<ProgressView> {
    const view = registry.get(id);
    if (!view || view.source === 'brain') {
      throw new Error(`找不到对话：${id}`);
    }

    const transcriptPath = registry.getTranscriptPath(id);
    const recent = transcriptPath ? await readTranscript(transcriptPath) : [];

    return {
      id: view.id,
      title: view.title,
      status: view.status,
      recent,
    };
  }

  function proposeSend(id: string, text: string): Proposal {
    const view = registry.get(id);
    if (!view) {
      throw new Error(`找不到对话：${id}`);
    }
    if (view.source !== 'hosted') {
      throw new Error('这个对话只能去看看，不能由大氖猫直接转发消息');
    }
    if (!text.trim()) {
      throw new Error('消息内容不能为空');
    }

    return proposals.enqueue({
      id: crypto.randomUUID(),
      kind: 'send',
      targetId: id,
      text,
      state: 'pending',
    });
  }

  function proposeNewSession(cwd: string, text: string): Proposal {
    if (!cwd.trim()) {
      throw new Error('工作目录不能为空');
    }
    if (!text.trim()) {
      throw new Error('初始指令不能为空');
    }

    return proposals.enqueue({
      id: crypto.randomUUID(),
      kind: 'new',
      cwd,
      text,
      state: 'pending',
    });
  }

  async function remember(kind: MemoryKind, text: string): Promise<MemoryWriteResult> {
    if (!memory) {
      return { ok: false, error: '长期记忆尚未就绪' };
    }
    const result = await memory.remember(kind, text);
    if ('rejected' in result) {
      return { ok: false, error: formatMemoryRejectReason(result.rejected) };
    }
    deps.onMemoryWrite?.(memory.revision);
    return { ok: true, id: result.id };
  }

  async function recall(opts?: MemoryRecallQuery): Promise<MemoryItem[]> {
    if (!memory) {
      return [];
    }
    return memory.recall({
      query: opts?.query,
      from: opts?.from,
      to: opts?.to,
      limit: MEMORY_RECALL_LIMIT,
    });
  }

  async function forget(id: string): Promise<MemoryWriteResult> {
    if (!memory) {
      return { ok: false, error: '长期记忆尚未就绪' };
    }
    const deleted = await memory.forget(id);
    if (!deleted) {
      return { ok: false, error: '找不到这条记忆' };
    }
    deps.onMemoryWrite?.(memory.revision);
    return { ok: true, id };
  }

  async function updateMemory(id: string, text: string): Promise<MemoryWriteResult> {
    if (!memory) {
      return { ok: false, error: '长期记忆尚未就绪' };
    }
    const result = await memory.update(id, text);
    if ('rejected' in result) {
      return { ok: false, error: formatMemoryRejectReason(result.rejected) };
    }
    deps.onMemoryWrite?.(memory.revision);
    return { ok: true, id: result.id };
  }

  return {
    listSessions,
    readProgress,
    proposeSend,
    proposeNewSession,
    perform: deps.perform ?? (() => ({ ok: false, error: '桌宠表演尚未就绪' })),
    getPerformCatalog: deps.getPerformCatalog ?? (() => ({ faces: [], poses: [] })),
    remember,
    recall,
    forget,
    updateMemory,
    proposals,
  };
}
