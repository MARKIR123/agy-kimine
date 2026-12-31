import { promises as fs, openSync, fstatSync, readSync, closeSync } from 'node:fs';

export type TranscriptRole = 'user' | 'agent' | 'tool';

export interface TranscriptItem {
  role: TranscriptRole;
  text: string;
}

export interface ReadTranscriptOptions {
  maxBytes?: number;
  maxItems?: number;
}

const DEFAULT_MAX_BYTES = 262144;
const DEFAULT_MAX_ITEMS = 8;
const MAX_TEXT_LEN = 300;

const IGNORED_TYPES = new Set([
  'SYSTEM_MESSAGE',
  'CHECKPOINT',
  'CONVERSATION_HISTORY',
  'ERROR_MESSAGE',
]);

function truncateText(raw: string, maxLen = MAX_TEXT_LEN): string {
  const normalized = raw.trim();
  if (normalized.length <= maxLen) return normalized;
  return normalized.slice(0, maxLen - 1) + '…';
}

function formatToolCalls(toolCalls: unknown[]): string {
  const names: string[] = [];
  for (const call of toolCalls) {
    if (call && typeof call === 'object' && 'name' in call && typeof call.name === 'string') {
      const name = call.name.trim();
      if (name) names.push(name);
    }
  }
  return names.join(', ');
}

function mapTranscriptRecord(record: unknown): TranscriptItem[] {
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    return [];
  }

  const entry = record as Record<string, unknown>;
  const type = typeof entry.type === 'string' ? entry.type : '';
  const source = typeof entry.source === 'string' ? entry.source : '';
  const content = typeof entry.content === 'string' ? entry.content : '';

  if (IGNORED_TYPES.has(type)) {
    return [];
  }

  if (type === 'USER_INPUT') {
    return content.trim() ? [{ role: 'user', text: truncateText(content) }] : [];
  }

  if (type === 'PLANNER_RESPONSE') {
    const out: TranscriptItem[] = [];
    if (content.trim()) {
      out.push({ role: 'agent', text: truncateText(content) });
    }
    if (Array.isArray(entry.tool_calls) && entry.tool_calls.length > 0) {
      const toolSummary = formatToolCalls(entry.tool_calls);
      if (toolSummary) {
        out.push({ role: 'tool', text: truncateText(toolSummary) });
      }
    }
    return out;
  }

  // Tool steps and tool outputs emitted under source === 'MODEL'
  // (e.g. GENERIC, RUN_COMMAND, VIEW_FILE, LIST_DIRECTORY, GREP_SEARCH, CODE_ACTION)
  if (source === 'MODEL' && content.trim()) {
    return [{ role: 'tool', text: truncateText(content) }];
  }

  return [];
}

/**
 * Reads up to `maxBytes` from the tail of an Antigravity `transcript_full.jsonl`
 * file and returns the last `maxItems` normalized entries without throwing on
 * missing files, truncated lines, or malformed JSON.
 */
export async function readTranscriptTail(
  filePath: string,
  opts?: ReadTranscriptOptions,
): Promise<TranscriptItem[]> {
  const maxBytes = opts?.maxBytes ?? DEFAULT_MAX_BYTES;
  const maxItems = opts?.maxItems ?? DEFAULT_MAX_ITEMS;

  if (!filePath || maxBytes <= 0 || maxItems <= 0) {
    return [];
  }

  const items: TranscriptItem[] = [];
  for (const entry of parseLines(await readTail(filePath, maxBytes))) {
    items.push(...mapTranscriptRecord(entry));
  }
  return items.slice(-maxItems);
}

function* parseLines(chunk: string) {
  for (const line of chunk.split(/\r?\n/)) {
    if (!line) continue;
    try { yield JSON.parse(line); } catch { /* 半行或无效记录 */ }
  }
}

async function readTail(filePath: string, maxBytes: number): Promise<string> {
  let handle: fs.FileHandle | undefined;
  try {
    handle = await fs.open(filePath, 'r');
    const { size } = await handle.stat();
    if (size <= 0) {
      return '';
    }

    const start = Math.max(0, size - maxBytes);
    const length = size - start;
    const buffer = Buffer.allocUnsafe(length);

    let totalRead = 0;
    while (totalRead < length) {
      const { bytesRead } = await handle.read(
        buffer,
        totalRead,
        length - totalRead,
        start + totalRead,
      );
      if (bytesRead === 0) break;
      totalRead += bytesRead;
    }

    let chunk = buffer.subarray(0, totalRead).toString('utf8');
    if (start > 0) {
      const firstNewline = chunk.indexOf('\n');
      if (firstNewline === -1) {
        return '';
      }
      chunk = chunk.slice(firstNewline + 1);
    }

    return chunk;
  } catch {
    return '';
  } finally {
    await handle?.close().catch(() => {});
  }
}

const TURN_BYTES = 4 * 1024 * 1024;
export interface TurnRead { userTexts: string[]; reply: string; lastStep: number }

function explicitInput(row: {source?:unknown;content?:unknown}) {
  if (row.source !== 'USER_EXPLICIT' || typeof row.content !== 'string') return false;
  const text = (/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/.exec(row.content)?.[1] ?? row.content).trim();
  return !!text && !text.startsWith('[pet] knock') && !text.startsWith('[pet] 心跳');
}

// PreInvocation 必须在返回注入内容之前记录分界，避免把上一轮同文消息当作送达凭据。
export function turnBoundary(file: string, previousAfter?: number) {
  let lastStep = -1, checkpoint = -1;
  let lastInput = -1, lastResponse = -1, explicitStep = -1, explicitAt = 0;
  let fd: number | undefined;
  let chunk = '';
  try {
    fd = openSync(file, 'r');
    const size = fstatSync(fd).size;
    const buffer = Buffer.allocUnsafe(Math.min(size, TURN_BYTES));
    const length = readSync(fd, buffer, 0, buffer.length, size - buffer.length);
    chunk = buffer.toString('utf8', 0, length);
    for (const row of parseLines(chunk)) {
      if (!Number.isInteger(row?.step_index)) continue;
      lastStep = row.step_index;
      if (row.type === 'CHECKPOINT') checkpoint = lastStep;
      if (row.type === 'USER_INPUT') {
        lastInput = lastStep;
        if (explicitInput(row)) {
          explicitStep = lastStep;
          explicitAt = Date.parse(row.created_at);
        }
      }
      if (row.type === 'PLANNER_RESPONSE') lastResponse = lastStep;
    }
  } catch { /* 新会话的文件可能还不存在。 */ }
  finally { if (fd !== undefined) closeSync(fd); }
  return { lastStep, checkpoint, explicitStep, explicitAt, hasNewInput: lastInput > lastResponse,
    previous: previousAfter === undefined ? undefined : parseTurn(chunk, previousAfter) };
}

export async function readTurnDetails(file: string, afterStep: number) {
  return parseTurn(await readTail(file, TURN_BYTES), afterStep);
}

function parseTurn(chunk: string, afterStep: number) {
  const userTexts: string[] = [];
  const injected: string[] = [];
  const paragraphs: string[] = [];
  let lastStep = afterStep, explicitStep = -1;
  for (const row of parseLines(chunk)) {
    if (!Number.isInteger(row?.step_index) || row.step_index <= afterStep) continue;
    lastStep = Math.max(lastStep, row.step_index);
    const content = typeof row.content === 'string' ? row.content : '';
    if (row.type === 'USER_INPUT') {
      paragraphs.length = 0;
      const text = /<USER_REQUEST>\r?\n([\s\S]*)\r?\n<\/USER_REQUEST>\s*(?:<ADDITIONAL_METADATA>|$)/.exec(content)?.[1] ?? content;
      if (explicitInput(row)) explicitStep = row.step_index;
      userTexts.push(text);
      if (row.source === 'SYSTEM_SDK') injected.push(text);
    } else if (row.type === 'PLANNER_RESPONSE' && content.trim()) {
      paragraphs.push(content);
    }
  }
  const body = paragraphs.join('\n\n');
  return { userTexts, injected, explicitStep, hasBody: !!body, reply: body.trim() === '。' ? '' : body, lastStep };
}

export async function readTurn(file: string, afterStep: number): Promise<TurnRead> {
  const { userTexts, reply, lastStep } = await readTurnDetails(file, afterStep);
  return { userTexts, reply, lastStep };
}
