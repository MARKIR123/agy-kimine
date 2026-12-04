/**
 * Original 8px–12px pixel-art SVG icons for agy-mascot UI.
 * All shapes sit on an exact integer pixel grid with shape-rendering="crispEdges"
 * so they scale cleanly at 1×–4× with zero anti-aliasing or system emoji.
 */

export type PixelIconName =
  | 'done'
  | 'error'
  | 'waiting'
  | 'working'
  | 'idle'
  | 'trash'
  | 'pencil'
  | 'bell'
  | 'eye'
  | 'close'
  | 'send'
  | 'star'
  | 'copy'
  | 'chevronDown'
  | 'chevronUp'
  | 'chevronRight'
  | 'check'
  | 'eyeClosed'
  | 'magnifier'
  | 'brain'
  | 'chat'
  | 'memory'
  | 'sound'
  | 'soundMuted'
  | 'door';

const ICON_SVG: Record<PixelIconName, string> = {
  // 12x12 green pixel circle + white pixel checkmark (BV1241 style)
  done: `<svg viewBox="0 0 12 12" shape-rendering="crispEdges" aria-hidden="true">
    <path fill="#2a2238" d="M4 0h4v1h2v1h1v2h1v4h-1v2h-1v1H8v1H4v-1H2v-1H1V8H0V4h1V2h1V1h2z"/>
    <path fill="#34b86a" d="M4 1h4v1h2v2h1v4h-1v2H8v1H4v-1H2V8H1V4h1V2h2z"/>
    <path fill="#5ee08e" d="M4 1h4v1H3v1H2V2h2z"/>
    <path fill="#1f7a44" d="M2 9h1v1h5V9h2v1H8v1H4v-1H2z"/>
    <path fill="#ffffff" d="M8 3h1v2H8v1H7v1H6v1H5v1H4V8H3V7H2V6h2v1h1V6h1V5h1V4h1z"/>
  </svg>`,

  // 12x12 red pixel circle + white pixel exclamation mark (BV1241 style)
  error: `<svg viewBox="0 0 12 12" shape-rendering="crispEdges" aria-hidden="true">
    <path fill="#2a2238" d="M4 0h4v1h2v1h1v2h1v4h-1v2h-1v1H8v1H4v-1H2v-1H1V8H0V4h1V2h1V1h2z"/>
    <path fill="#e5485b" d="M4 1h4v1h2v2h1v4h-1v2H8v1H4v-1H2V8H1V4h1V2h2z"/>
    <path fill="#ff7d8d" d="M4 1h4v1H3v1H2V2h2z"/>
    <path fill="#9e2538" d="M2 9h1v1h5V9h2v1H8v1H4v-1H2z"/>
    <path fill="#ffffff" d="M5 2h2v5H5zm0 6h2v2H5z"/>
  </svg>`,

  // 12x12 amber pixel circle + pixel hourglass (waiting / maybe-waiting)
  waiting: `<svg viewBox="0 0 12 12" shape-rendering="crispEdges" aria-hidden="true">
    <path fill="#2a2238" d="M4 0h4v1h2v1h1v2h1v4h-1v2h-1v1H8v1H4v-1H2v-1H1V8H0V4h1V2h1V1h2z"/>
    <path fill="#f0a528" d="M4 1h4v1h2v2h1v4h-1v2H8v1H4v-1H2V8H1V4h1V2h2z"/>
    <path fill="#ffd166" d="M4 1h4v1H3v1H2V2h2z"/>
    <path fill="#a86810" d="M2 9h1v1h5V9h2v1H8v1H4v-1H2z"/>
    <path fill="#2a2238" d="M3 2h6v1H8v2H7v2h1v2h1v1H3V9h1V7h1V5H4V3H3z"/>
    <path fill="#fff8e1" d="M4 3h4v1H7v1H5V4H4zm1 4h2v1h1v1H4V8h1z"/>
  </svg>`,

  // 12x12 blue-purple pixel circle + pixel sparkles/activity dots (working / thinking)
  working: `<svg viewBox="0 0 12 12" shape-rendering="crispEdges" aria-hidden="true">
    <path fill="#2a2238" d="M4 0h4v1h2v1h1v2h1v4h-1v2h-1v1H8v1H4v-1H2v-1H1V8H0V4h1V2h1V1h2z"/>
    <path fill="#6f66f0" d="M4 1h4v1h2v2h1v4h-1v2H8v1H4v-1H2V8H1V4h1V2h2z"/>
    <path fill="#9d96ff" d="M4 1h4v1H3v1H2V2h2z"/>
    <path fill="#453db3" d="M2 9h1v1h5V9h2v1H8v1H4v-1H2z"/>
    <path fill="#ffffff" d="M2 5h2v2H2zm3 0h2v2H5zm3 0h2v2H8z"/>
  </svg>`,

  // 12x12 lavender pixel circle + 4-point star (idle)
  idle: `<svg viewBox="0 0 12 12" shape-rendering="crispEdges" aria-hidden="true">
    <path fill="#2a2238" d="M4 0h4v1h2v1h1v2h1v4h-1v2h-1v1H8v1H4v-1H2v-1H1V8H0V4h1V2h1V1h2z"/>
    <path fill="#a696d6" d="M4 1h4v1h2v2h1v4h-1v2H8v1H4v-1H2V8H1V4h1V2h2z"/>
    <path fill="#c8bcf0" d="M4 1h4v1H3v1H2V2h2z"/>
    <path fill="#6c5b9e" d="M2 9h1v1h5V9h2v1H8v1H4v-1H2z"/>
    <path fill="#ffffff" d="M5 3h2v2h2v2H7v2H5V7H3V5h2z"/>
  </svg>`,

  // 12x12 lavender-indigo pixel circle + trash can (destructive tool alert, BV1241 homage)
  trash: `<svg viewBox="0 0 12 12" shape-rendering="crispEdges" aria-hidden="true">
    <path fill="#2a2238" d="M4 0h4v1h2v1h1v2h1v4h-1v2h-1v1H8v1H4v-1H2v-1H1V8H0V4h1V2h1V1h2z"/>
    <path fill="#7b6cf0" d="M4 1h4v1h2v2h1v4h-1v2H8v1H4v-1H2V8H1V4h1V2h2z"/>
    <path fill="#a99eff" d="M4 1h4v1H3v1H2V2h2z"/>
    <path fill="#ffffff" d="M5 2h2v1h2v1H3V3h2zm-1 3h4v4H4z"/>
    <path fill="#7b6cf0" d="M5 6h1v2H5zm2 0h1v2H7z"/>
  </svg>`,

  // 10x10 pixel pencil (hoverbar chat/input button)
  pencil: `<svg viewBox="0 0 10 10" shape-rendering="crispEdges" aria-hidden="true">
    <path fill="#2a2238" d="M6 0h2v1h1v1h1v2H9v1H8v1H7v1H6v1H5v1H1V9H0V5h1V4h1V3h1V2h1V1h2z"/>
    <path fill="#f292d4" d="M7 1h1v1h1v1H8V2H7z"/>
    <path fill="#b28dff" d="M5 2h2v1h1v1H7v1H6v1H5v1H4V6H3V5h1V4h1V3z"/>
    <path fill="#ffd466" d="M2 6h2v2H2z"/>
    <path fill="#2a2238" d="M1 8h1v1H1z"/>
  </svg>`,

  // 10x10 pixel bell (hoverbar tray button)
  bell: `<svg viewBox="0 0 10 10" shape-rendering="crispEdges" aria-hidden="true">
    <path fill="#2a2238" d="M4 0h2v1h1v1h1v3h1v2h1v1H7v1H6v1H4V9H3V8H0V7h1V5h1V2h1V1h1z"/>
    <path fill="#ffd166" d="M4 1h2v1h1v3h1v2H2V5h1V2h1z"/>
    <path fill="#fff3b0" d="M4 2h1v3H4z"/>
    <path fill="#f0a528" d="M6 2h1v3h1v2H6zM4 8h2v1H4z"/>
  </svg>`,

  // 10x10 pixel eye (hoverbar hide button)
  eye: `<svg viewBox="0 0 10 10" shape-rendering="crispEdges" aria-hidden="true">
    <path fill="#2a2238" d="M3 1h4v1h2v1h1v4H9v1H7v1H3V8H1V7H0V3h1V2h2z"/>
    <path fill="#faf7ff" d="M3 2h4v1h2v4H7v1H3V7H1V3h2z"/>
    <path fill="#7c6cf5" d="M4 3h2v4H4zM3 4h4v2H3z"/>
    <path fill="#2a2238" d="M4 4h2v2H4z"/>
    <path fill="#ffffff" d="M4 4h1v1H4z"/>
  </svg>`,

  // 8x8 pixel close cross
  close: `<svg viewBox="0 0 8 8" shape-rendering="crispEdges" aria-hidden="true">
    <path fill="currentColor" d="M1 1h2v1h2V1h2v2H6v2h1v2H5V6H3v1H1V5h1V3H1z"/>
  </svg>`,

  // 8x8 pixel send arrow
  send: `<svg viewBox="0 0 8 8" shape-rendering="crispEdges" aria-hidden="true">
    <path fill="currentColor" d="M1 1h2v1h2v1h2v2H5v1H3v1H1V5h2V4H1V3h2V2H1z"/>
  </svg>`,

  // 8x8 Gemini 4-point pixel star
  star: `<svg viewBox="0 0 8 8" shape-rendering="crispEdges" aria-hidden="true">
    <path fill="#5ec2ff" d="M3 0h2v2H3z"/>
    <path fill="#8c7dff" d="M2 2h4v4H2zM0 3h2v2H0z"/>
    <path fill="#e879c8" d="M6 3h2v2H6zM3 6h2v2H3z"/>
    <path fill="#ffffff" d="M3 3h2v2H3z"/>
  </svg>`,

  // 8x8 pixel clipboard / copy check
  copy: `<svg viewBox="0 0 8 8" shape-rendering="crispEdges" aria-hidden="true">
    <path fill="#2a2238" d="M2 0h4v1h1v6H1V1h1z"/>
    <path fill="#faf7ff" d="M2 2h4v4H2z"/>
    <path fill="#8c7dff" d="M3 1h2v1H3z"/>
    <path fill="#34b86a" d="M3 4h1v1h1V3h1v2H5v1H3z"/>
  </svg>`,

  // 8x8 pixel chevron down
  chevronDown: `<svg viewBox="0 0 8 8" shape-rendering="crispEdges" aria-hidden="true">
    <path fill="currentColor" d="M1 2h2v1h2V2h2v2H6v1H5v1H3V5H2V4H1z"/>
  </svg>`,

  // 8x8 pixel chevron up
  chevronUp: `<svg viewBox="0 0 8 8" shape-rendering="crispEdges" aria-hidden="true">
    <path fill="currentColor" d="M3 2h2v1h1v1h1v2H5V5H3v1H1V4h1V3h1z"/>
  </svg>`,

  // 8x8 pixel right-pointing submenu triangle
  chevronRight: `<svg viewBox="0 0 8 8" shape-rendering="crispEdges" aria-hidden="true">
    <path fill="currentColor" d="M2 1h1v6H2zm1 1h1v4H3zm1 1h1v2H4z"/>
  </svg>`,

  // 8x8 bold pixel checkmark for active menu options
  check: `<svg viewBox="0 0 8 8" shape-rendering="crispEdges" aria-hidden="true">
    <path fill="currentColor" d="M7 1h1v1H7zM6 2h2v1H6zM5 3h2v1H5zM0 4h2v1H0zM4 4h2v1H4zM1 5h4v1H1zM2 6h2v1H2z"/>
  </svg>`,

  // 10x10 pixel closed eye with lashes (context menu: hide neon cat)
  eyeClosed: `<svg viewBox="0 0 10 10" shape-rendering="crispEdges" aria-hidden="true">
    <path fill="#e4dbff" d="M2 2h6v1H2z"/>
    <path fill="#bfaef5" d="M1 3h8v1H2v1h6V4h1V3H1z"/>
    <path fill="#2a2238" d="M0 3h1v1H0zm9 0h1v1H9zM1 4h1v1H1zm7 0h1v1H8zM2 5h6v1H2zM1 6h1v1H1zm2 0h1v2H3zm3 0h1v2H6zm2 0h1v1H8z"/>
  </svg>`,

  // 10x10 pixel magnifying glass (context menu: scale)
  magnifier: `<svg viewBox="0 0 10 10" shape-rendering="crispEdges" aria-hidden="true">
    <path fill="#e8e4ff" d="M2 1h3v1h1v3H5v1H2V5H1V2h1z"/>
    <path fill="#ffffff" d="M2 2h1v1H2zM1 3h1v1H1z"/>
    <path fill="#7c6cf5" d="M5 6h2v1h1v1h1v1H7V8H6V7H5z"/>
    <path fill="#2a2238" d="M2 0h3v1H2zM1 1h1v1H1zm4 0h1v1H5zM0 2h1v3H0zm6 0h1v3H6zM1 5h1v1H1zm4 0h1v1H5zm1 0h1v1H6zM2 6h3v1H2zm5 0h1v1H7zM5 7h1v1H5zm3 0h1v1H8zM6 8h1v1H6zm3 0h1v1H9zM7 9h2v1H7z"/>
  </svg>`,

  // 10x10 pixel Gemini purple-pink brain (context menu: brain model)
  brain: `<svg viewBox="0 0 10 10" shape-rendering="crispEdges" aria-hidden="true">
    <path fill="#b28dff" d="M2 2h2v1h1v3H4v1H3V6H2V5H1V3h1z"/>
    <path fill="#dfd0ff" d="M2 3h1v1H2z"/>
    <path fill="#f094d8" d="M6 2h2v1h1v2H8v1H7v1H6V6H5V3h1z"/>
    <path fill="#ffd4f2" d="M7 3h1v1H7z"/>
    <path fill="#2a2238" d="M2 1h2v1H2zm4 0h2v1H6zM1 2h1v1H1zm3 0h2v1H4zm4 0h1v1H8zM0 3h1v3H0zm9 0h1v3H9zM2 4h1v1H2zm5 0h1v1H7zM1 6h1v1H1zm3 0h2v2H4zm4 0h1v1H8zM2 7h1v1H2zm5 0h1v1H7zM3 8h4v1H3z"/>
  </svg>`,

  // 10x10 pixel chat bubble (context menu: chat history)
  chat: `<svg viewBox="0 0 10 10" shape-rendering="crispEdges" aria-hidden="true">
    <path fill="#2a2238" d="M1 1h8v1h1v5H9v1H5v1H4v1H3V8H1V7H0V2h1z"/>
    <path fill="#faf7ff" d="M1 2h8v5H4v1H3V7H1z"/>
    <path fill="#b28dff" d="M2 3h6v1H2zm0 2h4v1H2z"/>
  </svg>`,

  // 10x10 pixel memory notebook (context menu: her memories)
  memory: `<svg viewBox="0 0 10 10" shape-rendering="crispEdges" aria-hidden="true">
    <path fill="#2a2238" d="M2 0h7v9H8v1H2V9H1V1h1z"/>
    <path fill="#b28dff" d="M2 1h1v7H2z"/>
    <path fill="#faf7ff" d="M3 1h5v7H3z"/>
    <path fill="#f094d8" d="M4 2h3v1H4zm0 2h3v1H4z"/>
    <path fill="#e4dbff" d="M2 8h6v1H2z"/>
  </svg>`,

  // 10x10 pixel speaker (context menu: sound on)
  sound: `<svg viewBox="0 0 10 10" shape-rendering="crispEdges" aria-hidden="true">
    <path fill="#2a2238" d="M4 1h2v8H4V8H3V7H0V3h3V2h1z"/>
    <path fill="#faf7ff" d="M1 4h2v2H1zM4 2h1v6H4V7H3V3h1z"/>
    <path fill="#b28dff" d="M7 3h1v4H7zM9 2h1v6H9z"/>
  </svg>`,

  // 10x10 pixel muted speaker with red cross (context menu: sound muted)
  soundMuted: `<svg viewBox="0 0 10 10" shape-rendering="crispEdges" aria-hidden="true">
    <path fill="#2a2238" d="M4 1h2v8H4V8H3V7H0V3h3V2h1z"/>
    <path fill="#e4dbff" d="M1 4h2v2H1zM4 2h1v6H4V7H3V3h1z"/>
    <path fill="#e5485b" d="M7 3h1v1H7zm2 0h1v1H9zM8 4h1v2H8zM7 6h1v1H7zm2 0h1v1H9z"/>
  </svg>`,

  // 10x10 pixel exit door with arrow (context menu: quit)
  door: `<svg viewBox="0 0 10 10" shape-rendering="crispEdges" aria-hidden="true">
    <path fill="#e6dcff" d="M1 1h4v8H1z"/>
    <path fill="#ffffff" d="M1 1h1v7H1z"/>
    <path fill="#7c6cf5" d="M3 5h1v1H3z"/>
    <path fill="#2a2238" d="M0 0h6v1H0zM0 1h1v8H0zm5 0h1v2H5zm0 6h1v2H5zM0 9h6v1H0z"/>
    <path fill="#e5485b" d="M7 2h1v1h1v1h1v1H9v1H8v1H7V6h1V5H4V4h4V3H7z"/>
  </svg>`,
};

export function createPixelIcon(
  name: PixelIconName,
  className = 'px-icon',
): HTMLSpanElement {
  const span = document.createElement('span');
  span.className = `${className} px-icon--${name}`;
  span.innerHTML = ICON_SVG[name];
  return span;
}

export function iconForSessionStatus(
  status: string,
  label?: string,
): PixelIconName {
  if (label && /删|rm\b|drop|delete|remove/i.test(label) && status === 'error') {
    return 'trash';
  }
  switch (status) {
    case 'done':
      return 'done';
    case 'error':
      return 'error';
    case 'waiting':
    case 'maybe-waiting':
      return 'waiting';
    case 'working':
    case 'thinking':
      return 'working';
    default:
      return 'idle';
  }
}
