const MAX_USER_INPUT_LEN = 200;
const MAX_TOOL_LABEL_LEN = 60;

const BRAIN_DENY_REASON = '氖猫的大脑只能用桌宠工具';
const BRAIN_ALLOWED_TOOLS = new Set([
  'mcp_pet-tools_list_sessions',
  'mcp_pet-tools_read_progress',
  'mcp_pet-tools_propose_send',
  'mcp_pet-tools_propose_new_session',
  'mcp_pet-tools_remember',
  'mcp_pet-tools_recall',
  'mcp_pet-tools_forget',
  'mcp_pet-tools_update_memory',
]);

/**
 * Truncates text to at most `maxLen` characters.
 * @param {string} text
 * @param {number} maxLen
 * @returns {string}
 */
function truncateLabel(text, maxLen = MAX_TOOL_LABEL_LEN) {
  if (text.length <= maxLen) return text;
  return text.slice(0, maxLen - 1) + '…';
}

/**
 * Collapses whitespace runs into single spaces and trims ends.
 * @param {unknown} value
 * @returns {string}
 */
function normalizeText(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim();
}

/**
 * Extracts the final path segment for both Windows and POSIX paths.
 * @param {unknown} filePath
 * @returns {string}
 */
function baseName(filePath) {
  if (typeof filePath !== 'string') return '';
  const trimmed = filePath.trim().replace(/[\\/]+$/, '');
  if (!trimmed) return '';
  const parts = trimmed.split(/[\\/]/);
  return parts[parts.length - 1] || trimmed;
}

/**
 * Infers session store origin from Antigravity's artifactDirectoryPath.
 * @param {unknown} artifactDirectoryPath
 * @returns {'desktop' | 'cli' | 'unknown'}
 */
function detectStore(artifactDirectoryPath) {
  if (typeof artifactDirectoryPath !== 'string' || !artifactDirectoryPath) {
    return 'unknown';
  }
  const normalized = artifactDirectoryPath.replace(/\\/g, '/').toLowerCase();
  if (normalized.includes('/.gemini/antigravity-cli/')) {
    return 'cli';
  }
  if (normalized.includes('/.gemini/antigravity/')) {
    return 'desktop';
  }
  return 'unknown';
}

/**
 * Generates a concise Chinese action label (<= 60 chars) for a tool call.
 * Parameter keys follow observed Antigravity hook / transcript schemas.
 * @param {string} name
 * @param {Record<string, unknown> | null | undefined} args
 * @returns {string}
 */
export function toolLabel(name, args) {
  const toolName = typeof name === 'string' ? name : '';
  const a = args && typeof args === 'object' ? args : {};

  let label = '';
  switch (toolName) {
    case 'read_file': {
      const file = baseName(a.Path);
      if (file) label = `读 ${file}`;
      break;
    }
    case 'view_file': {
      const file = baseName(a.AbsolutePath);
      if (file) label = `读 ${file}`;
      break;
    }
    case 'write_file': {
      const file = baseName(a.Path);
      if (file) label = `写 ${file}`;
      break;
    }
    case 'write_to_file': {
      const file = baseName(a.TargetFile);
      if (file) label = `写 ${file}`;
      break;
    }
    case 'edit_file': {
      const file = baseName(a.Path);
      if (file) label = `改 ${file}`;
      break;
    }
    case 'replace_file_content':
    case 'multi_replace_file_content': {
      const file = baseName(a.TargetFile);
      if (file) label = `改 ${file}`;
      break;
    }
    case 'run_command': {
      const cmd = normalizeText(a.CommandLine);
      if (cmd) label = `运行 ${cmd}`;
      break;
    }
    case 'search_web': {
      const q = normalizeText(a.query);
      if (q) label = `搜索 ${q}`;
      break;
    }
    case 'grep_search': {
      const q = normalizeText(a.Query);
      if (q) label = `搜索 ${q}`;
      break;
    }
    case 'find_by_name': {
      const pat = normalizeText(a.Pattern);
      if (pat) label = `查找 ${pat}`;
      break;
    }
    case 'list_dir': {
      const dir = baseName(a.DirectoryPath);
      if (dir) label = `看目录 ${dir}`;
      break;
    }
    case 'read_url_content': {
      const url = normalizeText(a.Url);
      if (url) label = `读网页 ${url}`;
      break;
    }
    default:
      break;
  }

  return truncateLabel(label || toolName, MAX_TOOL_LABEL_LEN);
}

/**
 * Checks whether a PreToolUse toolCall is one of the 4 allowed pet-tools MCP tools.
 * Uses exact matching against observed `mcp_pet-tools_<toolName>` names.
 * @param {{ name?: unknown; args?: unknown } | null | undefined} toolCall
 * @returns {boolean}
 */
export function isBrainToolAllowed(toolCall) {
  if (!toolCall || typeof toolCall !== 'object') return false;
  return typeof toolCall.name === 'string' && BRAIN_ALLOWED_TOOLS.has(toolCall.name);
}

export function isMain(payload, mainId) {
  return typeof mainId === 'string' && !!mainId && payload?.conversationId === mainId &&
    (payload.rootConversationId === undefined || payload.rootConversationId === mainId);
}

/**
 * @param {string} ev
 * @param {Record<string, any> | null} [payload]
 * @param {string | { brainId?: string | null, mainId?: string | null, injectSteps?: unknown[] } | null} [options]
 */
export function hookReply(ev, payload, options) {
  const { brainId, mainId, injectSteps } = typeof options === 'string' ? { brainId: options } : options ?? {};
  const main = isMain(payload, mainId);
  if (main && ev === 'PreInvocation' && Array.isArray(injectSteps) && injectSteps.length) {
    return { injectSteps };
  }
  if (ev === 'PreToolUse') {
    const tool = payload?.toolCall;
    if (!main && (/^mcp_agy-mascot_pet_/.test(tool?.name) ||
        (tool?.name === 'call_mcp_tool' && String(tool.args?.ServerName).includes('agy-mascot')))) {
      return { decision: 'deny', reason: '这是氖猫主会话专用的工具' };
    }
    if (
      typeof brainId === 'string' &&
      brainId.length > 0 &&
      payload &&
      typeof payload === 'object' &&
      payload.conversationId === brainId &&
      !isBrainToolAllowed(payload.toolCall)
    ) {
      return { decision: 'deny', reason: BRAIN_DENY_REASON };
    }
    return { decision: 'allow' };
  }
  if (ev === 'Stop') return { decision: 'stop' };
  return {};
}

/**
 * Converts a raw Antigravity hook stdin payload into a compact BridgeEvent.
 * @param {string} ev
 * @param {Record<string, any> | null | undefined} payload
 * @param {number} [now]
 * @returns {Record<string, any> | null}
 */
export function toBridgeEvent(ev, payload, now = Date.now()) {
  if (!payload || typeof payload !== 'object') return null;

  const conversationId =
    typeof payload.conversationId === 'string' ? payload.conversationId : '';
  if (!conversationId) return null;

  const eventName =
    typeof ev === 'string' && ev.length > 0
      ? ev
      : typeof payload.hookEventName === 'string'
        ? payload.hookEventName
        : '';
  if (!eventName) return null;

  const event = {
    ev: eventName,
    conversationId,
    t: typeof now === 'number' ? now : Date.now(),
    store: detectStore(payload.artifactDirectoryPath),
  };

  if (payload.rootConversationId !== undefined) event.rootConversationId = payload.rootConversationId;
  if (Number.isInteger(payload.invocationNum)) event.invocationNum = payload.invocationNum;
  if (typeof payload.transcriptPath === 'string' && payload.transcriptPath.length > 0) {
    event.transcriptPath = payload.transcriptPath;
  }

  if (typeof payload.lastUserInput === 'string' && payload.lastUserInput.length > 0) {
    event.lastUserInput = payload.lastUserInput.slice(0, MAX_USER_INPUT_LEN);
  }

  if (
    payload.toolCall &&
    typeof payload.toolCall === 'object' &&
    typeof payload.toolCall.name === 'string' &&
    payload.toolCall.name.length > 0
  ) {
    event.tool = {
      id: typeof payload.toolCall.id === 'string' ? payload.toolCall.id : '',
      name: payload.toolCall.name,
      label: toolLabel(payload.toolCall.name, payload.toolCall.args),
    };
  }

  if (typeof payload.error === 'string' && payload.error.length > 0) {
    event.error = payload.error;
  } else if (
    payload.error &&
    typeof payload.error === 'object' &&
    typeof payload.error.message === 'string' &&
    payload.error.message.length > 0
  ) {
    event.error = payload.error.message;
  }

  if (
    typeof payload.terminationReason === 'string' &&
    payload.terminationReason.length > 0
  ) {
    event.terminationReason = payload.terminationReason;
  }

  if (typeof payload.fullyIdle === 'boolean') {
    event.fullyIdle = payload.fullyIdle;
  }

  return event;
}
