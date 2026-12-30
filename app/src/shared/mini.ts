import type { CursorPosition, ProgressView, SessionView } from './types.js';

// Window origin is the top left. The logical position is the foot centre in DIPs.
export const MINI_W = 56;
export const MINI_H = 80;

export interface MiniState {
  view: SessionView;
  slot: number;
  scale: number;
  reduced: boolean;
  left: number;
  top: number;
  drop?: 'fall' | 'land';
  walking: -1 | 0 | 1;
  leaving: boolean;
  card: boolean;
}
export type MiniInput = 'ready' | 'over' | 'out' | 'hold' | 'move' | 'drop' |
  'press' | 'release' | 'rub' | 'open' | 'close' | 'look' | 'read' | 'left';
export interface MiniPort {
  send(input: MiniInput): void;
  onState(cb: (state: MiniState) => void): void;
  progress(): Promise<ProgressView | null>;
}
export interface MiniAttention {
  busy: boolean;
  look?: CursorPosition;
  lifted?: boolean;
  rubbed?: boolean;
}
