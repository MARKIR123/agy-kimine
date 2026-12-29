/**
 * Field mapping observed from real Antigravity `transcript_full.jsonl` logs
 * (`~/.gemini/antigravity-cli/brain/<id>/.system_generated/logs/transcript_full.jsonl`
 *  and `~/.gemini/antigravity/brain/<id>/.system_generated/logs/transcript_full.jsonl`):
 *
 * Each line is a JSON object with `step_index`, `source`, `type`, `status`, `created_at`:
 * - `type === 'USER_INPUT'` (`source: 'USER_EXPLICIT'`), `content: string`
 *   -> `{ role: 'user', text }`
 * - `type === 'PLANNER_RESPONSE'` (`source: 'MODEL'`):
 *   - `content: string` (non-empty) -> `{ role: 'agent', text }`
 *   - `tool_calls: Array<{ name: string; args?: Record<string, unknown> }>` -> `{ role: 'tool', text }`
 * - Tool execution / result steps (`source: 'MODEL'`, e.g. `GENERIC`, `RUN_COMMAND`,
 *   `VIEW_FILE`, `LIST_DIRECTORY`, `GREP_SEARCH`, `CODE_ACTION`) with `content: string`
 *   -> `{ role: 'tool', text }`
 * - Internal system records (`SYSTEM_MESSAGE`, `CHECKPOINT`, `CONVERSATION_HISTORY`,
 *   `ERROR_MESSAGE`) and unrecognized/malformed entries -> skipped.
 */
import { describe, expect, it, afterEach } from 'vitest';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readTranscriptTail } from '../src/main/transcript.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixturePath = (name: string) => path.join(__dirname, 'fixtures', name);

const tempFiles: string[] = [];

afterEach(async () => {
  while (tempFiles.length > 0) {
    const file = tempFiles.pop()!;
    await fs.rm(file, { force: true }).catch(() => {});
  }
});

describe('readTranscriptTail', () => {
  it('reads the last N items in order with correct roles and 300-char truncation', async () => {
    const items = await readTranscriptTail(fixturePath('transcript-normal.jsonl'), {
      maxItems: 4,
    });

    expect(items).toHaveLength(4);
    expect(items.map((i) => i.role)).toEqual(['agent', 'user', 'tool', 'agent']);
    expect(items[0].text).toContain('vitest run');
    expect(items[1].text).toBe('Run the tests now.');
    expect(items[2].text).toContain('Command exited with code 0');
    expect(items[3].text.length).toBeLessThanOrEqual(300);
    expect(items[3].text.endsWith('…')).toBe(true);
  });

  it('defaults to maxItems = 8 and maps tool_calls and tool outputs', async () => {
    const items = await readTranscriptTail(fixturePath('transcript-normal.jsonl'));

    // Fixture has 9 lines total: 2 are SYSTEM_MESSAGE and CHECKPOINT (skipped) -> 7 items
    expect(items).toHaveLength(7);
    expect(items[0]).toEqual({
      role: 'user',
      text: 'Please inspect the project configuration and tell me what scripts exist.',
    });
    expect(items[1].role).toBe('tool');
    expect(items[1].text).toContain('read_file');
    expect(items[2].role).toBe('tool');
    expect(items[2].text).toContain('demo-app');
  });

  it('returns [] when file does not exist', async () => {
    const missing = path.join(os.tmpdir(), `nonexistent-${Date.now()}-${Math.random()}.jsonl`);
    const items = await readTranscriptTail(missing);
    expect(items).toEqual([]);
  });

  it('skips a truncated half-line at the start of the file', async () => {
    const items = await readTranscriptTail(fixturePath('transcript-truncated.jsonl'));
    expect(items).toEqual([
      { role: 'user', text: 'First complete user message after truncated line.' },
      { role: 'agent', text: 'First complete agent reply.' },
    ]);
  });

  it('skips unrecognizable and malformed lines without throwing', async () => {
    const items = await readTranscriptTail(fixturePath('transcript-malformed.jsonl'));
    expect(items).toEqual([
      { role: 'user', text: 'Valid user prompt amidst noise.' },
      { role: 'agent', text: 'Valid agent response.' },
    ]);
  });

  it('reads only the tail of a 300 MB sparse file (well under a full read)', async () => {
    const sparseFile = path.join(os.tmpdir(), `sparse-transcript-${Date.now()}.jsonl`);
    tempFiles.push(sparseFile);

    const handle = await fs.open(sparseFile, 'w');
    try {
      await handle.truncate(300 * 1024 * 1024);
      const tail =
        '\n' +
        JSON.stringify({
          step_index: 99,
          source: 'USER_EXPLICIT',
          type: 'USER_INPUT',
          status: 'DONE',
          content: 'Tail user message',
        }) +
        '\n' +
        JSON.stringify({
          step_index: 100,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          status: 'DONE',
          content: 'Tail agent message',
        }) +
        '\n';
      await handle.write(tail, 300 * 1024 * 1024, 'utf8');
    } finally {
      await handle.close();
    }

    const start = performance.now();
    const items = await readTranscriptTail(sparseFile);
    const elapsedMs = performance.now() - start;

    expect(items).toEqual([
      { role: 'user', text: 'Tail user message' },
      { role: 'agent', text: 'Tail agent message' },
    ]);
    expect(elapsedMs).toBeLessThan(1000);
  }, 30_000); // creating a 300 MB file on Windows NTFS takes several seconds
});

import { readTurn } from '../src/main/transcript.js';

it('collects all user inputs but only the reply after the last interruption', async () => {
  expect(await readTurn(fixturePath('turn.jsonl'), 1)).toEqual({
    userTexts: ['看看', '保留 </USER_REQUEST> 原样\n第二行'], reply: '正文一\n\n正文二', lastStep: 7,
  });
  expect(await readTurn(fixturePath('turn.jsonl'), 7)).toEqual({ userTexts: [], reply: '', lastStep: 7 });
});

it.each(['', '  。 ', '长'.repeat(5000)])('reads tool-only, silent or full reply %# and skips unfinished JSON', async content => {
  const file = path.join(os.tmpdir(), 'turn-' + Math.random() + '.jsonl');
  tempFiles.push(file);
  await fs.writeFile(file, JSON.stringify({ step_index: 3, type: 'PLANNER_RESPONSE', content, tool_calls: [{}] }) +
    '\n{"step_index":4,"content":"没写完');
  expect(await readTurn(file, 2)).toEqual({ userTexts: [], lastStep: 3, reply: content.length > 10 ? content : '' });
});
