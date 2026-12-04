import { type ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BRAIN_DEBUG_LOG_LIMIT, MASCOT_DATA_DIR } from '../../shared/config.js';
import type { BrainDebugInfo, BrainLogEntry, BrainLogLine } from '../../shared/types.js';
import { explainBrainIssue } from '../brain/issues.js';
import type { SessionRegistry } from '../registry.js';
import { AcpFileLogger } from './log-file.js';
import { JsonRpcPeer } from './rpc.js';

export type PromptBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; mimeType: 'image/png'; data: string };

export class NotCommandableError extends Error {
  readonly sessionId: string;

  constructor(sessionId: string) {
    super(`Session is not commandable: ${sessionId}`);
    this.name = 'NotCommandableError';
    this.sessionId = sessionId;
  }
}

export interface AcpMcpServerConfig {
  name?: string;
  command: string;
  args: string[];
  env?: Record<string, string>;
}

export interface AcpManagerOptions {
  command?: string;
  args?: string[];
  registry: SessionRegistry;
  mcpServer?: AcpMcpServerConfig;
  homeDir?: string;
  env?: NodeJS.ProcessEnv;
  onDebugUpdate?: (update: BrainDebugInfo) => void;
  onStderrIssue?: (message: string) => void;
  restartGraceMs?: number;
  restartTimeoutMs?: number;
}

export interface AcpSessionSummary {
  sessionId: string;
  title?: string;
  updatedAt?: string;
}

export interface AcpPermissionOption {
  optionId: string;
  name: string;
  kind: string;
}

export interface AcpToolCallInfo {
  toolCallId?: string;
  title?: string;
  name?: string;
  toolName?: string;
  kind?: string;
  rawInput?: unknown;
  _meta?: Record<string, unknown>;
}

interface AcpPermissionRequestParams {
  sessionId?: string;
  toolCall?: AcpToolCallInfo;
  options?: AcpPermissionOption[];
}

interface AcpPermissionResult {
  outcome:
    | { outcome: 'selected'; optionId: string }
    | { outcome: 'cancelled' };
}

interface AcpSessionUpdateParams {
  sessionId?: string;
  update?: {
    sessionUpdate?: string;
    title?: string;
    content?: { type?: string; text?: string };
  };
}

interface AcpWireMcpServer {
  name: string;
  command: string;
  args: string[];
  env: Array<{ name: string; value: string }>;
}

interface ManagedSessionMeta {
  source: 'hosted' | 'brain';
  cwd: string;
  mcpServers: AcpWireMcpServer[];
  persona?: string;
}

interface ActivePrompt {
  chunks: string[];
  onChunk?: (s: string) => void;
  markedError: boolean;
}

interface PendingPermission {
  requestId: string | number;
  resolve: (res: AcpPermissionResult) => void;
  reject: (err: Error) => void;
}

const BRAIN_INFO_FILE = 'brain.json';
const BRAIN_CWD_DIR = 'brain-cwd';
const DEBUG_PUSH_INTERVAL_MS = 500;
const DEFAULT_RESTART_GRACE_MS = 2_000;
const DEFAULT_RESTART_TIMEOUT_MS = 6_000;
const ACCOUNT_EMAIL = /[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/i;
const PET_TOOL_REGEX =
  /(?:^|[^a-zA-Z0-9]|_)(list_sessions|read_progress|propose_send|propose_new_session|remember|recall|forget|update_memory)(?:$|[^a-zA-Z0-9])/;

function toWireMcpServer(cfg: AcpMcpServerConfig): AcpWireMcpServer {
  return {
    name: cfg.name ?? 'pet-tools',
    command: cfg.command,
    args: [...cfg.args],
    env: Object.entries(cfg.env ?? {}).map(([name, value]) => ({ name, value })),
  };
}

function isPetToolCall(toolCall?: AcpToolCallInfo): boolean {
  if (!toolCall) return false;
  if (
    toolCall.kind === 'execute' ||
    toolCall.kind === 'edit' ||
    toolCall.kind === 'delete'
  ) {
    return false;
  }

  // Real agy acp populates `name` with the tool identifier and `title` with the
  // human-readable description/command line; when `name`/`toolName` is present,
  // check only those authoritative fields to avoid title spoofing.
  const explicitNames: string[] = [];
  if (typeof toolCall.name === 'string' && toolCall.name.trim()) {
    explicitNames.push(toolCall.name);
  }
  if (typeof toolCall.toolName === 'string' && toolCall.toolName.trim()) {
    explicitNames.push(toolCall.toolName);
  }
  if (explicitNames.length > 0) {
    return explicitNames.some((n) => PET_TOOL_REGEX.test(n));
  }

  const fallbackCandidates: string[] = [];
  if (typeof toolCall.title === 'string') fallbackCandidates.push(toolCall.title);
  if (toolCall._meta && typeof toolCall._meta === 'object') {
    for (const val of Object.values(toolCall._meta)) {
      if (typeof val === 'string') fallbackCandidates.push(val);
    }
  }

  return fallbackCandidates.some((c) => PET_TOOL_REGEX.test(c));
}

function formatPermissionSummary(toolCall?: AcpToolCallInfo): string {
  const name = toolCall?.name || toolCall?.toolName;
  const title = toolCall?.title;
  const base =
    title && name && title !== name
      ? `${name}: ${title}`
      : title || name || toolCall?.kind || 'tool';
  let extra = '';
  if (!title && toolCall?.rawInput !== undefined && toolCall.rawInput !== null) {
    if (typeof toolCall.rawInput === 'string') {
      extra = toolCall.rawInput;
    } else if (typeof toolCall.rawInput === 'object') {
      const obj = toolCall.rawInput as Record<string, unknown>;
      const cmd =
        obj.CommandLine ?? obj.command ?? obj.Path ?? obj.path ?? obj.TargetFile;
      if (typeof cmd === 'string' && cmd.trim()) {
        extra = cmd.trim();
      } else {
        try {
          const serialized = JSON.stringify(obj);
          if (serialized && serialized !== '{}') extra = serialized;
        } catch {
          // Ignore unserializable rawInput
        }
      }
    }
  }
  const combined = extra && !base.includes(extra) ? `${base}: ${extra}` : base;
  return combined.length > 120 ? combined.slice(0, 120) : combined;
}

function quoteWinArg(arg: string): string {
  if (!/[\s"&|<>^()]/.test(arg)) return arg;
  return `"${arg.replace(/"/g, '\\"')}"`;
}

const STRIPPED_ENV_PREFIX = /^(ORCA_|CLAUDE_CODE_)/i;

export function sanitizeAcpEnv(
  baseEnv: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const clean: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(baseEnv)) {
    if (value === undefined) continue;
    if (STRIPPED_ENV_PREFIX.test(key)) continue;
    clean[key] = value;
  }
  return clean;
}

function buildSystemPromptMeta(persona?: string): Record<string, unknown> | undefined {
  if (!persona) return undefined;
  return {
    antigravity: {
      systemPrompt: {
        append: persona,
      },
    },
  };
}

export class AcpManager {
  private readonly command: string;
  private readonly args: string[];
  private readonly registry: SessionRegistry;
  private readonly mcpServer?: AcpMcpServerConfig;
  private readonly homeDir: string;
  private readonly baseEnv?: NodeJS.ProcessEnv;
  private readonly onDebugUpdate?: AcpManagerOptions['onDebugUpdate'];
  private readonly onStderrIssue?: AcpManagerOptions['onStderrIssue'];
  private readonly restartGraceMs: number;
  private readonly restartTimeoutMs: number;

  private child: ChildProcess | null = null;
  private peer: JsonRpcPeer | null = null;
  private initPromise: Promise<JsonRpcPeer> | null = null;
  private restartPromise: Promise<void> | null = null;
  private shuttingDown = false;

  private readonly debug: Omit<BrainDebugInfo, 'logs'>;
  private readonly debugLogs: BrainLogLine[] = [];
  private oldestLogIndex = 0;
  private readonly fileLogger: AcpFileLogger;
  private debugChild: ChildProcess | null = null;
  private debugTimer: ReturnType<typeof setTimeout> | null = null;
  private lastPushedRevision = 0;

  private brainId: string | null = null;
  private brainModel: string | null = null;
  private brainSessionEpoch = 0;
  private readonly sessions = new Map<string, ManagedSessionMeta>();
  private readonly loadedSessions = new Set<string>();
  private readonly activePrompts = new Map<string, ActivePrompt>();
  private readonly pendingPermissions = new Map<string, PendingPermission>();
  private readonly lastReplies = new Map<string, string>();

  constructor(opts: AcpManagerOptions) {
    this.command = opts.command ?? 'agy';
    this.args = opts.args ?? ['acp'];
    this.registry = opts.registry;
    this.mcpServer = opts.mcpServer;
    this.homeDir = opts.homeDir ?? os.homedir();
    this.baseEnv = opts.env;
    this.onDebugUpdate = opts.onDebugUpdate;
    this.onStderrIssue = opts.onStderrIssue;
    this.restartGraceMs = opts.restartGraceMs ?? DEFAULT_RESTART_GRACE_MS;
    this.restartTimeoutMs = opts.restartTimeoutMs ?? DEFAULT_RESTART_TIMEOUT_MS;
    this.fileLogger = new AcpFileLogger({
      dir: path.join(this.homeDir, MASCOT_DATA_DIR, 'logs'),
      onFileNameChange: (logFile) => {
        if (this.debug.logFile !== logFile) {
          this.debug.logFile = logFile;
          this.debugChanged();
        }
      },
    });
    this.debug = {
      revision: 0,
      status: 'not-started',
      commandLine: [this.command, ...this.args].map(quoteWinArg).join(' '),
      pid: null,
      startedAt: null,
      exitCode: null,
      initializeResponse: null,
      accountHint: '未知（agy 未报告）',
      lastError: null,
      logFile: this.fileLogger.getCurrentFileName(),
    };
  }

  getLogsDir(): string {
    return this.fileLogger.dir;
  }

  getBrainSessionEpoch(): number {
    return this.brainSessionEpoch;
  }

  getDebugInfo(): BrainDebugInfo {
    return {
      ...this.debug,
      logs: [
        ...this.debugLogs.slice(this.oldestLogIndex),
        ...this.debugLogs.slice(0, this.oldestLogIndex),
      ],
    };
  }

  private debugChanged(): void {
    this.debug.revision++;
    if (!this.onDebugUpdate || this.debugTimer || this.shuttingDown) return;
    this.debugTimer = setTimeout(() => {
      this.debugTimer = null;
      const update = this.getDebugInfo();
      update.logs = update.logs.filter(({ seq }) => seq > this.lastPushedRevision);
      this.lastPushedRevision = update.revision;
      this.onDebugUpdate?.(update);
    }, DEBUG_PUSH_INTERVAL_MS);
    this.debugTimer.unref();
  }

  private appendLog(entry: BrainLogEntry): void {
    const line = { ...entry, seq: this.debug.revision + 1, ts: Date.now() };
    if (this.debugLogs.length < BRAIN_DEBUG_LOG_LIMIT) {
      this.debugLogs.push(line);
    } else {
      this.debugLogs[this.oldestLogIndex] = line;
      this.oldestLogIndex = (this.oldestLogIndex + 1) % BRAIN_DEBUG_LOG_LIMIT;
    }
    this.fileLogger.append(line);
    this.debugChanged();
  }

  private getBrainInfoPath(): string {
    return path.join(this.homeDir, MASCOT_DATA_DIR, BRAIN_INFO_FILE);
  }

  private getBrainCwdPath(): string {
    return path.join(this.homeDir, MASCOT_DATA_DIR, BRAIN_CWD_DIR);
  }

  private readSavedBrainId(): string | null {
    try {
      const raw = fs.readFileSync(this.getBrainInfoPath(), 'utf8');
      const parsed: unknown = JSON.parse(raw);
      if (
        parsed &&
        typeof parsed === 'object' &&
        'sessionId' in parsed &&
        typeof parsed.sessionId === 'string' &&
        parsed.sessionId.trim().length > 0
      ) {
        return parsed.sessionId;
      }
    } catch {
      // No saved brain.json yet
    }
    return null;
  }

  private saveBrainId(sessionId: string): void {
    const filePath = this.getBrainInfoPath();
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify({ sessionId }), 'utf8');
  }

  private ensurePeer(): Promise<JsonRpcPeer> {
    if (this.restartPromise) {
      return this.restartPromise.then(() => {
        if (this.shuttingDown) throw new Error('AcpManager disposed');
        return this.ensurePeer();
      });
    }
    if (this.peer && !this.peer.isClosed && this.initPromise) {
      return this.initPromise;
    }
    if (this.debugChild) {
      return this.restart().then(() => this.ensurePeer());
    }

    this.shuttingDown = false;
    this.loadedSessions.clear();

    const child = spawn(this.command, this.args, {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: sanitizeAcpEnv(this.baseEnv ?? process.env),
    });

    this.debugChild = child;
    this.debug.status = 'running';
    this.debug.pid = child.pid ?? null;
    this.debug.startedAt = Date.now();
    this.debug.exitCode = null;
    this.debug.accountHint = '未知（agy 未报告）';
    this.debug.lastError = null;
    this.debugChanged();

    const peer = new JsonRpcPeer(child.stdin, child.stdout, {
      onStdout: (text) => this.appendLog({ source: 'stdout', text }),
      onMessage: (rpc) => {
        if (this.debugChild === child && rpc.errorMessage) this.debug.lastError = rpc.errorMessage;
        this.appendLog({ source: 'rpc', rpc });
      },
    });
    this.child = child;
    this.peer = peer;

    let stderrTail = '';
    let stderrBuffer = '';
    const logStderr = (line: string): void => {
      const text = line.replace(/\r$/, '');
      let issue: string | undefined;
      if (this.debugChild === child) {
        const account = text.match(ACCOUNT_EMAIL)?.[0];
        if (account) this.debug.accountHint = account;
        issue = explainBrainIssue(text);
        if (issue) this.debug.lastError = text;
      }
      this.appendLog({ source: 'stderr', text });
      if (issue && !this.shuttingDown && !this.restartPromise) {
        this.onStderrIssue?.(issue);
      }
    };
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      stderrTail = (stderrTail + chunk).slice(-4096);
      const lines = (stderrBuffer + chunk).split('\n');
      stderrBuffer = lines.pop() ?? '';
      for (const line of lines) logStderr(line);
    });
    child.stderr.once('end', () => {
      if (stderrBuffer) logStderr(stderrBuffer);
    });

    peer.onNotification('session/update', (params) => {
      this.handleSessionUpdate(params);
    });

    peer.onRequest('session/request_permission', (params, id) => {
      return this.handlePermissionRequest(params, id);
    });

    child.stdout.once('end', () => {
      const detail = stderrTail.trim();
      const suffix = detail ? `: ${detail.slice(-300)}` : '';
      this.handleProcessDown(
        child,
        peer,
        new Error(`ACP process stdout closed unexpectedly${suffix}`),
      );
    });

    child.on('error', (err) => {
      this.handleProcessDown(child, peer, err);
    });

    child.on('exit', (code, signal) => {
      const detail = stderrTail.trim();
      const suffix = detail ? `: ${detail.slice(-300)}` : '';
      const err = new Error(
        `ACP process exited (code=${code ?? 'null'}, signal=${signal ?? 'null'})${suffix}`,
      );
      this.handleProcessDown(child, peer, err);
    });
    child.once('close', (code) => {
      if (this.debugChild !== child) return;
      this.debug.status = 'exited';
      this.debug.exitCode = code;
      this.debugChild = null;
      this.debugChanged();
    });

    const init = peer
      .request('initialize', {
        protocolVersion: 1,
        clientCapabilities: {
          fs: { readTextFile: false, writeTextFile: false },
          terminal: false,
        },
        clientInfo: {
          name: 'agy-mascot',
          version: '0.1.0',
        },
      })
      .then((response) => {
        if (this.debugChild === child) {
          this.debug.initializeResponse = response;
          const account = JSON.stringify(response)?.match(ACCOUNT_EMAIL)?.[0];
          if (account) this.debug.accountHint = account;
          this.debugChanged();
        }
        return peer;
      })
      .catch((err: unknown) => {
        const error = err instanceof Error ? err : new Error(String(err));
        this.handleProcessDown(child, peer, error);
        try {
          child.kill();
        } catch {
          // Ignore kill errors
        }
        throw error;
      });

    this.initPromise = init;
    return init;
  }

  private handleProcessDown(
    child: ChildProcess,
    peer: JsonRpcPeer,
    reason: Error,
    recordError = true,
  ): void {
    if (this.child !== child) return;

    if (recordError) {
      this.debug.lastError = reason.message;
      this.debugChanged();
    }

    const activeHosted = new Set<string>();
    const affectedHosted = new Set<string>();
    for (const [sessionId, prompt] of this.activePrompts.entries()) {
      if (this.sessions.get(sessionId)?.source === 'hosted') {
        activeHosted.add(sessionId);
        affectedHosted.add(sessionId);
        prompt.markedError = true;
      }
    }
    for (const sessionId of this.pendingPermissions.keys()) {
      if (this.sessions.get(sessionId)?.source === 'hosted') {
        affectedHosted.add(sessionId);
      }
    }

    this.child = null;
    this.peer = null;
    this.initPromise = null;
    this.loadedSessions.clear();

    const perms = Array.from(this.pendingPermissions.values());
    this.pendingPermissions.clear();
    for (const perm of perms) {
      perm.reject(reason);
    }

    peer.close(reason);

    if (!this.shuttingDown) {
      for (const sessionId of affectedHosted) {
        if (!activeHosted.has(sessionId)) {
          this.appendLog({
            source: 'event',
            text: `session_error session=${sessionId} error=${reason.message}`,
          });
        }
        this.registry.markError(sessionId, reason.message);
      }
    }
  }

  private handleSessionUpdate(rawParams: unknown): void {
    if (!rawParams || typeof rawParams !== 'object') return;
    const params = rawParams as AcpSessionUpdateParams;
    const sessionId = params.sessionId;
    const update = params.update;
    if (!sessionId || !update || typeof update !== 'object') return;

    if (update.sessionUpdate === 'session_info_update') {
      if (typeof update.title === 'string' && update.title.length > 0) {
        this.registry.setTitle(sessionId, update.title);
      }
      return;
    }

    if (update.sessionUpdate === 'agent_message_chunk') {
      const text = update.content?.type === 'text' ? update.content.text : undefined;
      if (typeof text !== 'string') return;
      const active = this.activePrompts.get(sessionId);
      if (!active) {
        // Ignore historical replay chunks emitted during session/load.
        return;
      }
      active.chunks.push(text);
      active.onChunk?.(text);
    }
  }

  private handlePermissionRequest(
    rawParams: unknown,
    requestId: string | number,
  ): Promise<AcpPermissionResult> {
    const params = (rawParams && typeof rawParams === 'object'
      ? rawParams
      : {}) as AcpPermissionRequestParams;
    const sessionId = params.sessionId ?? '';
    const options = Array.isArray(params.options) ? params.options : [];
    const toolCall = params.toolCall;
    const toolName =
      toolCall?.name || toolCall?.toolName || toolCall?.title || toolCall?.kind || 'tool';
    const toolLabel =
      toolCall?.title && toolCall.title !== toolName
        ? `${toolName} (${toolCall.title})`
        : toolName;
    this.appendLog({
      source: 'event',
      text: `permission_request session=${sessionId} tool=${toolLabel}`,
    });

    const isBrain =
      sessionId === this.brainId ||
      this.sessions.get(sessionId)?.source === 'brain' ||
      this.registry.get(sessionId)?.source === 'brain';

    if (isBrain) {
      if (isPetToolCall(toolCall)) {
        const allowOpt =
          options.find((o) => o.kind === 'allow_once') ??
          options.find((o) => o.kind.includes('allow'));
        if (allowOpt) {
          this.appendLog({
            source: 'event',
            text: `permission_answer session=${sessionId} auto selected option=${allowOpt.optionId}`,
          });
          return Promise.resolve({
            outcome: { outcome: 'selected', optionId: allowOpt.optionId },
          });
        }
        this.appendLog({
          source: 'event',
          text: `permission_answer session=${sessionId} auto cancelled`,
        });
        return Promise.resolve({ outcome: { outcome: 'cancelled' } });
      }

      const rejectOpt =
        options.find((o) => o.kind === 'reject_once') ??
        options.find((o) => o.kind.includes('reject'));
      if (rejectOpt) {
        this.appendLog({
          source: 'event',
          text: `permission_answer session=${sessionId} auto selected option=${rejectOpt.optionId}`,
        });
        return Promise.resolve({
          outcome: { outcome: 'selected', optionId: rejectOpt.optionId },
        });
      }
      this.appendLog({
        source: 'event',
        text: `permission_answer session=${sessionId} auto cancelled`,
      });
      return Promise.resolve({ outcome: { outcome: 'cancelled' } });
    }

    const previous = this.pendingPermissions.get(sessionId);
    if (previous) {
      this.pendingPermissions.delete(sessionId);
      this.appendLog({
        source: 'event',
        text: `permission_answer session=${sessionId} cancelled (superseded)`,
      });
      previous.resolve({ outcome: { outcome: 'cancelled' } });
    }

    const summary = formatPermissionSummary(toolCall);

    this.registry.setPermission(sessionId, {
      requestId,
      toolName,
      summary,
      options: options.map((o) => ({
        optionId: o.optionId,
        kind: o.kind,
        name: o.name,
      })),
    });

    return new Promise<AcpPermissionResult>((resolve, reject) => {
      this.pendingPermissions.set(sessionId, { requestId, resolve, reject });
    });
  }

  private async ensureSessionLoaded(sessionId: string): Promise<JsonRpcPeer> {
    const peer = await this.ensurePeer();
    if (this.loadedSessions.has(sessionId)) {
      return peer;
    }

    const meta = this.sessions.get(sessionId);
    const loadParams: Record<string, unknown> = {
      sessionId,
      cwd: meta?.cwd ?? process.cwd(),
      mcpServers: meta?.mcpServers ?? [],
    };
    const _meta = buildSystemPromptMeta(meta?.persona);
    if (_meta) {
      loadParams._meta = _meta;
    }

    await peer.request('session/load', loadParams);
    this.loadedSessions.add(sessionId);
    if (sessionId === this.brainId) {
      this.brainSessionEpoch += 1;
    }
    return peer;
  }

  private async runPrompt(
    peer: JsonRpcPeer,
    sessionId: string,
    blocks: PromptBlock[],
    onChunk?: (s: string) => void,
  ): Promise<void> {
    const state: ActivePrompt = {
      chunks: [],
      onChunk,
      markedError: false,
    };
    this.activePrompts.set(sessionId, state);

    try {
      const result = await peer.request<{ stopReason?: string } | null>('session/prompt', {
        sessionId,
        prompt: blocks,
      });
      this.lastReplies.set(sessionId, state.chunks.join(''));
      const stopReason =
        result && typeof result === 'object' && typeof result.stopReason === 'string'
          ? result.stopReason
          : 'unknown';
      this.appendLog({
        source: 'event',
        text: `session_prompt_end session=${sessionId} stopReason=${stopReason}`,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.appendLog({
        source: 'event',
        text: `session_error session=${sessionId} error=${message}`,
      });
      if (!state.markedError && this.sessions.get(sessionId)?.source === 'hosted') {
        state.markedError = true;
        this.registry.markError(sessionId, message);
      }
      throw err;
    } finally {
      if (this.activePrompts.get(sessionId) === state) {
        this.activePrompts.delete(sessionId);
      }
    }
  }

  private async applyBrainModel(
    peer: JsonRpcPeer,
    sessionId: string,
    modelId?: string,
    currentModelId?: string,
  ): Promise<void> {
    if (!modelId || modelId === currentModelId) return;
    try {
      await peer.request('session/set_model', { sessionId, modelId });
    } catch {
      // Ignore if agent does not support session/set_model or rejects the model id.
    }
  }

  async setBrainModel(modelId: string): Promise<void> {
    this.brainModel = modelId;
    if (
      this.brainId &&
      this.loadedSessions.has(this.brainId) &&
      this.peer &&
      !this.peer.isClosed
    ) {
      await this.applyBrainModel(this.peer, this.brainId, modelId);
    }
  }

  async ensureBrain(persona: string, modelId?: string): Promise<string> {
    const desiredModel = modelId ?? this.brainModel ?? undefined;
    if (desiredModel) {
      this.brainModel = desiredModel;
    }
    const brainCwd = this.getBrainCwdPath();
    fs.mkdirSync(brainCwd, { recursive: true });
    const mcpServers = this.mcpServer ? [toWireMcpServer(this.mcpServer)] : [];

    if (this.brainId && this.loadedSessions.has(this.brainId) && this.peer && !this.peer.isClosed) {
      const meta = this.sessions.get(this.brainId);
      if (meta) {
        meta.persona = persona;
      }
      if (desiredModel) {
        await this.applyBrainModel(this.peer, this.brainId, desiredModel);
      }
      return this.brainId;
    }

    const peer = await this.ensurePeer();
    const savedId = this.brainId ?? this.readSavedBrainId();
    const _meta = buildSystemPromptMeta(persona);

    if (savedId) {
      try {
        const loadParams: Record<string, unknown> = {
          sessionId: savedId,
          cwd: brainCwd,
          mcpServers,
        };
        if (_meta) {
          loadParams._meta = _meta;
        }
        const loaded = await peer.request<{
          models?: { currentModelId?: string };
        }>('session/load', loadParams);
        this.brainId = savedId;
        this.sessions.set(savedId, {
          source: 'brain',
          cwd: brainCwd,
          mcpServers,
          persona,
        });
        this.loadedSessions.add(savedId);
        this.brainSessionEpoch += 1;
        this.registry.registerHosted(savedId, 'brain');
        await this.applyBrainModel(
          peer,
          savedId,
          desiredModel,
          loaded?.models?.currentModelId,
        );
        return savedId;
      } catch {
        // Saved brain conversation no longer exists; fall through to create a new one.
      }
    }

    const newParams: Record<string, unknown> = {
      cwd: brainCwd,
      mcpServers,
    };
    if (_meta) {
      newParams._meta = _meta;
    }

    const created = await peer.request<{
      sessionId: string;
      models?: { currentModelId?: string };
    }>('session/new', newParams);
    const sessionId = created.sessionId;
    this.saveBrainId(sessionId);
    this.brainId = sessionId;
    this.sessions.set(sessionId, {
      source: 'brain',
      cwd: brainCwd,
      mcpServers,
      persona,
    });
    this.loadedSessions.add(sessionId);
    this.brainSessionEpoch += 1;
    this.registry.registerHosted(sessionId, 'brain');
    await this.applyBrainModel(
      peer,
      sessionId,
      desiredModel,
      created?.models?.currentModelId,
    );
    return sessionId;
  }

  async newHosted(
    cwd: string,
    text: string,
    opts?: { systemPromptAppend?: string; onChunk?: (s: string) => void },
  ): Promise<string> {
    const peer = await this.ensurePeer();
    const newParams: Record<string, unknown> = {
      cwd,
      mcpServers: [],
    };
    const _meta = buildSystemPromptMeta(opts?.systemPromptAppend);
    if (_meta) {
      newParams._meta = _meta;
    }

    const created = await peer.request<{
      sessionId: string;
      models?: { currentModelId?: string };
    }>('session/new', newParams);
    const sessionId = created.sessionId;
    const model = created.models?.currentModelId ?? 'unknown';
    this.appendLog({
      source: 'event',
      text: `hosted_session_created session=${sessionId} cwd=${cwd} model=${model}`,
    });
    this.sessions.set(sessionId, {
      source: 'hosted',
      cwd,
      mcpServers: [],
      persona: opts?.systemPromptAppend,
    });
    this.loadedSessions.add(sessionId);
    this.registry.registerHosted(sessionId, 'hosted');

    await this.runPrompt(peer, sessionId, [{ type: 'text', text }], opts?.onChunk);
    return sessionId;
  }

  async send(
    id: string,
    text: string,
    opts?: { onChunk?: (s: string) => void },
  ): Promise<void> {
    const view = this.registry.get(id);
    const meta = this.sessions.get(id);
    const isCommandable =
      (meta !== undefined && (meta.source === 'hosted' || meta.source === 'brain')) ||
      (view !== undefined && (view.source === 'hosted' || view.source === 'brain'));

    if (!isCommandable || (view && view.source !== 'hosted' && view.source !== 'brain')) {
      throw new NotCommandableError(id);
    }

    const peer = await this.ensureSessionLoaded(id);
    await this.runPrompt(peer, id, [{ type: 'text', text }], opts?.onChunk);
  }

  async askBrain(text: string, onChunk: (s: string) => void): Promise<void> {
    await this.askBrainBlocks([{ type: 'text', text }], onChunk);
  }

  async askBrainBlocks(
    blocks: PromptBlock[],
    onChunk: (s: string) => void,
  ): Promise<void> {
    const sessionId = this.brainId;
    if (!sessionId) {
      throw new Error('Brain session is not initialized. Call ensureBrain() first.');
    }
    const peer = await this.ensureSessionLoaded(sessionId);
    await this.runPrompt(peer, sessionId, blocks, onChunk);
  }

  answerPermission(id: string, optionId: string | null): void {
    const pending = this.pendingPermissions.get(id);
    if (!pending) return;
    this.pendingPermissions.delete(id);
    this.registry.setPermission(id, undefined);
    const outcomeText = optionId === null ? 'cancelled' : `selected option=${optionId}`;
    this.appendLog({
      source: 'event',
      text: `permission_answer session=${id} ${outcomeText}`,
    });
    if (optionId === null) {
      pending.resolve({ outcome: { outcome: 'cancelled' } });
    } else {
      pending.resolve({ outcome: { outcome: 'selected', optionId } });
    }
  }

  async listAll(): Promise<AcpSessionSummary[]> {
    const peer = await this.ensurePeer();
    const res = await peer.request<{
      sessions?: Array<{ sessionId: string; title?: string; updatedAt?: string }>;
    }>('session/list', {});
    const sessions = Array.isArray(res?.sessions) ? res.sessions : [];
    return sessions.map((s) => {
      const summary: AcpSessionSummary = { sessionId: s.sessionId };
      if (s.title !== undefined) summary.title = s.title;
      if (s.updatedAt !== undefined) summary.updatedAt = s.updatedAt;
      return summary;
    });
  }

  getLastReply(id: string): string {
    return this.lastReplies.get(id) ?? '';
  }

  restart(): Promise<void> {
    if (this.restartPromise) return this.restartPromise;
    const child = this.debugChild;
    if (!child) return Promise.resolve();

    const stopped = new Promise<void>((resolve, reject) => {
      const onClose = (): void => {
        clearTimeout(grace);
        clearTimeout(deadline);
        resolve();
      };
      const grace = setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      }, this.restartGraceMs);
      grace.unref?.();
      const deadline = setTimeout(() => {
        child.off('close', onClose);
        const error = new Error('等待大脑进程退出超时');
        this.debug.lastError = error.message;
        this.debugChanged();
        reject(error);
      }, this.restartTimeoutMs);
      deadline.unref?.();
      child.once('close', onClose);
    });
    this.restartPromise = stopped.finally(() => {
      this.restartPromise = null;
    });
    if (this.peer) {
      this.handleProcessDown(child, this.peer, new Error('大脑正在重新连接'), false);
    }
    child.stdin?.end();
    return this.restartPromise;
  }

  dispose(): void {
    this.shuttingDown = true;
    this.fileLogger.dispose();
    if (this.debugTimer) clearTimeout(this.debugTimer);
    this.debugTimer = null;
    const reason = new Error('AcpManager disposed');

    const child = this.debugChild;
    const peer = this.peer;

    this.child = null;
    this.peer = null;
    this.initPromise = null;
    this.loadedSessions.clear();

    const perms = Array.from(this.pendingPermissions.values());
    this.pendingPermissions.clear();
    for (const perm of perms) {
      perm.reject(reason);
    }

    peer?.close(reason);

    if (child) {
      try {
        child.stdin?.end();
      } catch {
        // Ignore stdin end errors
      }
      try {
        child.kill();
      } catch {
        // Ignore kill errors
      }
    }
  }
}
