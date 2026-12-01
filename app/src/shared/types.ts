export type HookEventName =
  | 'SessionStart'
  | 'PreToolUse'
  | 'PostToolUse'
  | 'PreInvocation'
  | 'PostInvocation'
  | 'Stop';

export interface BridgeEvent {
  ev: HookEventName;
  conversationId: string;
  t: number; // t = Date.now() at bridge
  store: 'desktop' | 'cli' | 'unknown'; // from artifactDirectoryPath
  transcriptPath?: string;
  lastUserInput?: string; // lastUserInput 截断到 200 字
  tool?: { id: string; name: string; label: string }; // label 由 toolLabel() 生成，≤ 60 字
  error?: string;
  terminationReason?: string;
  fullyIdle?: boolean;
}

export type SessionSource = 'brain' | 'hosted' | 'external-cli' | 'desktop';

export type SessionStatus =
  | 'thinking'
  | 'working'
  | 'maybe-waiting'
  | 'waiting'
  | 'done'
  | 'error'
  | 'idle';

export interface SessionView {
  id: string;
  source: SessionSource;
  title: string;
  status: SessionStatus;
  label: string;
  startedAt: number;
  updatedAt: number;
  unread: boolean;
  commandable: boolean; // source === 'hosted'
  permission?: {
    requestId: string | number;
    toolName: string;
    summary: string;
    options: { optionId: string; kind: string; name: string }[];
  };
}

export interface ServerInfo {
  port: number;
  token: string;
  pid: number;
}

export interface ProgressView {
  id: string;
  title: string;
  status: SessionStatus;
  recent: { role: 'user' | 'agent' | 'tool'; text: string }[];
}

export interface Proposal {
  id: string;
  kind: 'send' | 'new';
  targetId?: string;
  cwd?: string;
  text: string;
  state: 'pending';
}

export interface BrainHttpHandlers {
  listSessions(): SessionView[];
  readProgress(id: string): Promise<ProgressView>;
  proposeSend(id: string, text: string): Proposal;
  proposeNewSession(cwd: string, text: string): Proposal;
}
