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
  | 'chevronUp';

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
