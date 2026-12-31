import { readFileSync, writeFileSync, lstatSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';

const tools = ['probe_panel', 'probe_inline', 'probe_action'];
const prefix = 'mcp_agy-mascot-probe_probe_';
const limit = 16;

function file() {
  const dir = process.env.PLUGIN_DATA;
  if (!dir || !isAbsolute(dir)) return;
  const path = join(dir, 'probe-events.json');
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (stat && (!stat.isFile() || stat.nlink !== 1 || stat.size > 4096)) return;
  return path;
}

// Rebuild entries from allowlisted fields. Never forward hook payloads.
export function events() {
  try {
    const path = file();
    if (!path) return [];
    const rows = JSON.parse(readFileSync(path, 'utf8'));
    return rows.slice(-limit).filter(r => r?.event === 'PreToolUse' &&
      tools.includes(r.tool) && typeof r.hasConversation === 'boolean')
      .map(({event, tool, hasConversation}) => ({event, tool, hasConversation}));
  } catch { return []; }
}

export function record(payload) {
  const tool = tools.find(name => payload?.toolCall?.name === prefix + name);
  if (!tool || (payload.hookEventName && payload.hookEventName !== 'PreToolUse')) return;
  const path = file();
  if (!path) return;
  const hasConversation = typeof payload.conversationId === 'string' && !!payload.conversationId.trim();
  const rows = [...events(), {event:'PreToolUse', tool, hasConversation}].slice(-limit);
  writeFileSync(path, JSON.stringify(rows), {mode:0o600});
}
