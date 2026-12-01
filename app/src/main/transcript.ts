import { promises as fs } from 'node:fs';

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

  let handle: fs.FileHandle | undefined;
  try {
    handle = await fs.open(filePath, 'r');
    const { size } = await handle.stat();
    if (size <= 0) {
      return [];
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
        return [];
      }
      chunk = chunk.slice(firstNewline + 1);
    }

    const items: TranscriptItem[] = [];
    for (const rawLine of chunk.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        continue;
      }
      items.push(...mapTranscriptRecord(parsed));
    }

    return items.slice(-maxItems);
  } catch {
    return [];
  } finally {
    await handle?.close().catch(() => {});
  }
}
