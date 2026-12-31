const MAX_USER_INPUT_LEN = 200;
const MAX_TOOL_LABEL_LEN = 60;
const MEMORY_TOOL_ARG_KEYS = Object.freeze({
  kimine_say: Object.freeze(['kind', 'text', 'face']),
  kimine_look: Object.freeze([]),
  kimine_recall: Object.freeze(['query', 'from', 'to']),
  kimine_remember: Object.freeze(['kind', 'text']),
  kimine_update_memory: Object.freeze(['id', 'text']),
  kimine_forget: Object.freeze(['id']),
});

/**
 * Checks whether a value is a plain object (Object.prototype or null prototype).
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isPlainObject(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Picks only declared argument keys (excluding undefined) for a known pet tool.
 * @param {unknown} name
 * @param {unknown} args
 * @returns {Record<string, unknown> | null}
 */
function pickToolArgs(name, args) {
  if (typeof name !== 'string' || !Object.hasOwn(MEMORY_TOOL_ARG_KEYS, name) || !isPlainObject(args)) {
    return null;
  }
  const picked = {};
  for (const key of MEMORY_TOOL_ARG_KEYS[name]) {
    if (Object.hasOwn(args, key) && args[key] !== undefined) {
      picked[key] = args[key];
    }
  }
  return picked;
}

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

export function isMain(payload, mainId) {
  return typeof mainId === 'string' && !!mainId && payload?.conversationId === mainId &&
    (payload.rootConversationId === undefined || payload.rootConversationId === mainId);
}

/**
 * @param {string} ev
 * @param {Record<string, any> | null} [payload]
 * @param {{ mainId?: string | null, injectSteps?: unknown[] } | null} [options]
 */
export function bindArgs(tool){
  const wrapped=tool?.name==='call_mcp_tool' && tool.args?.ServerName==='agy-kimine_pet';
  if(wrapped?tool.args.ToolName!=='kimine_pet_control':tool?.name!=='mcp_agy-kimine_pet_kimine_pet_control')return;
  let args=wrapped?tool.args.Arguments:tool.args;
  if(typeof args==='string'){
    try{args=JSON.parse(args)}catch{return}
  }
  if(args?.action==='bind')return args;
}

export function validBind(args){
  return Object.keys(args).every(k=>k==='action'||k==='nickname') &&
    (args.nickname===undefined || (typeof args.nickname==='string' && args.nickname.length<=24 &&
      !!args.nickname.trim() && !/[\x00-\x1f]/.test(args.nickname)));
}

export function hookReply(ev, payload, options) {
  const {mainId,injectSteps}=options??{};
  const main = isMain(payload, mainId);
  if (main && ev === 'PreInvocation' && Array.isArray(injectSteps) && injectSteps.length) {
    return { injectSteps };
  }
  if (ev === 'PreToolUse') {
    const tool = payload?.toolCall;
    const binding=bindArgs(tool);
    if(binding){
      if(!validBind(binding))return {decision:'deny',reason:'只可提供昵称，限 24 个字符，不能传会话 ID。'};
      if(!payload.conversationId || detectStore(payload.artifactDirectoryPath)!=='desktop' ||
         (payload.rootConversationId!==undefined && payload.rootConversationId!==payload.conversationId))
        return {decision:'deny',reason:'请在桌面端主会话绑定，命令行和子代理不支持绑定。'};
    }
    const name=tool?.name==='call_mcp_tool' && tool.args?.ServerName==='agy-kimine_pet'
      ? tool.args.ToolName : /^mcp_agy-kimine_pet_(.+)$/.exec(tool?.name)?.[1];
    if(name==='kimine_summon_panel' || name==='kimine_pet_control')return {decision:'allow'};
    if (!main && (/^mcp_agy-kimine_pet_/.test(tool?.name) ||
        (tool?.name === 'call_mcp_tool' && String(tool.args?.ServerName).includes('agy-kimine')))) {
      return { decision: 'deny', reason: '这是基米奈主会话专用的工具' };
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

  if (ev==='PreToolUse' && payload.toolCall) {
    const binding=bindArgs(payload.toolCall);
    if(binding && validBind(binding) && hookReply(ev,payload).decision==='allow'){
      event.bindCall=binding.nickname===undefined?{}:{nickname:binding.nickname};
    }
    const {name,args}=payload.toolCall;
    const wrapped=name==='call_mcp_tool' && args?.ServerName==='agy-kimine_pet';
    const key=wrapped ? args.ToolName : /^mcp_agy-kimine_pet_(.+)$/.exec(name)?.[1];
    if (typeof key==='string' && Object.hasOwn(MEMORY_TOOL_ARG_KEYS,key)) {
      let data=wrapped ? args.Arguments : args;
      if(typeof data==='string'){
        try {data=JSON.parse(data)} catch {return event}
      }
      const picked=pickToolArgs(key,data??{});
      if(picked){
        event.memoryCall={name:key,args:picked};
      }
    }
  }
  return event;
}
