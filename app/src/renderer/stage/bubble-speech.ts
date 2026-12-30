import type { Speech, SpeechBeat } from '../actor/speech.js';

type Voice = Pick<Speech, 'setSpeaking' | 'beat' | 'reset'>;
const MAX_MS = 6000;
const CHAR_MS = 100;
const PAUSE_MS = 350;

// The UI paints the whole string at once. Advance its beats on the draw clock,
// including the original deadlines when one frame covers several characters.
export class BubbleSpeech {
  private pending?: string;
  private chars: string[] = [];
  private index = 0;
  private next = 0;
  private end = 0;
  private fading = false;

  change = (text = '') => {
    this.pending = text.trim();
  };

  draw(voice: Voice, now: number, blocked: boolean) {
    if (blocked && this.pending === undefined && !this.chars.length && !this.fading) return;
    if (blocked || this.pending !== undefined) {
      if (this.chars.length) voice.setSpeaking(false, now);
      // A fade into a thought, a sleeping pose or a different line leaks the
      // previous mouth. Only let the natural end of a sentence fade.
      if (this.chars.length || this.fading) voice.reset();
      this.fading = false;
      this.chars = [];
      if (!blocked && this.pending) {
        for (const char of this.pending) {
          this.chars.push(char);
          if (this.chars.length === MAX_MS / CHAR_MS) break;
        }
      }
      this.pending = undefined;
      if (!this.chars.length) return;
      this.index = 0;
      this.next = now;
      this.end = now + MAX_MS;
      voice.setSpeaking(true, now);
    }
    if (!this.chars.length) return;
    while (this.next <= now && this.next < this.end && this.index < this.chars.length) {
      const char = this.chars[this.index++];
      const pause = /[\p{P}~～\n]/u.test(char);
      const stress = /[!?！？]/u.test(this.chars[this.index] ?? '') || this.index % 5 === 0;
      const beat: SpeechBeat = pause ? 'pause' : stress ? 'stress' : 'normal';
      if (pause || char.trim()) voice.beat(beat, this.next);
      this.next += pause ? PAUSE_MS : CHAR_MS;
    }
    if (now >= Math.min(this.end, this.next)) {
      voice.setSpeaking(false, Math.min(this.end, this.next));
      this.chars = [];
      this.fading = true;
    }
  }
}
