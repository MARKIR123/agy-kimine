// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import { Speech } from '../src/renderer/actor/speech.js';
import { BubbleSpeech } from '../src/renderer/stage/bubble-speech.js';
import { SpeechBubble } from '../src/renderer/ui/speech.js';
import { InputBubble } from '../src/renderer/ui/input.js';

function setup() {
  const voice = new Speech(() => .5);
  const beat = vi.spyOn(voice, 'beat');
  const speaking = vi.spyOn(voice, 'setSpeaking');
  const line = new BubbleSpeech();
  const callbacks = {onVoice: line.change, onLayoutChange: vi.fn()};
  const bubble = new SpeechBubble({...callbacks, onClick: vi.fn(), onIgnored: vi.fn()});
  const input = new InputBubble({...callbacks, onChoose: vi.fn(), onOpenChange: vi.fn()});
  const draw = (now: number, blocked = false) => {
    line.draw(voice,now,blocked);
    return voice.sample(now)?.mouth;
  };
  return {bubble,input,beat,speaking,draw};
}

it('times each visible character on the draw clock, even across skipped frames', () => {
  const {bubble,draw,beat,speaking} = setup();
  bubble.showMain('say','等你，来啦！');
  expect(draw(800)).toBe(1);
  expect(draw(1030)).toBe(0);
  expect(draw(1320)).toBe(0);
  expect(draw(1360)).toBe(1);
  expect(draw(1470)).toBe(2);
  expect(draw(1560)).toBe(0);
  expect(draw(2200)).toBeUndefined();
  expect(beat.mock.calls).toEqual([
    ['normal',800],['normal',900],['pause',1000],['normal',1350],['stress',1450],['pause',1550],
  ]);
  expect(speaking.mock.calls).toEqual([[true,800],[false,1900]]);
  bubble.hide();
});

it('drops the previous line on replacement, click, lift or sleep and never resumes it', () => {
  const {bubble,draw,beat} = setup();
  bubble.show('哼，我也在这儿呢。');
  expect(draw(100)).toBe(1);
  bubble.showMain('reply','好！');
  expect(draw(120)).toBe(2);
  bubble.showMain('os','算了');
  expect(draw(140)).toBeUndefined();
  bubble.showMain('notice','没送到');
  expect(draw(200)).toBeUndefined();
  bubble.showMain('say','还在这儿');
  expect(draw(300)).toBe(1);
  bubble.element.click();
  expect(draw(310)).toBeUndefined();
  bubble.showMain('reply','等一下');
  expect(draw(400)).toBe(1);
  expect(draw(420,true)).toBeUndefined();
  bubble.showMain('say','睡着时');
  expect(draw(500,true)).toBeUndefined();
  expect(draw(600)).toBeUndefined();
  expect(beat).toHaveBeenCalledTimes(4);
  bubble.hide();
});

it('caps a long reply at six seconds and leaves the text visible', () => {
  const {bubble,draw,beat,speaking} = setup();
  bubble.showMain('reply','字'.repeat(200),vi.fn());
  draw(420);
  draw(6500);
  expect(draw(6800)).toBeUndefined();
  expect(beat).toHaveBeenCalledTimes(60);
  expect(speaking.mock.calls).toEqual([[true,420],[false,6420]]);
  expect(bubble.isVisible).toBe(true);
  bubble.hide();
});

it('speaks a fresh inline reply but never rereads expanded history or delivery labels', () => {
  const {input,draw} = setup();
  input.open();
  input.setPreviewReply('查看全文');
  expect(draw(100)).toBeUndefined();
  input.setPreviewReply('收到',true);
  expect(draw(150)).toBe(1);
  input.setPreviewReply('（心声）困了');
  expect(draw(160)).toBeUndefined();
  input.setPreviewReply('你好',true);
  expect(draw(200)).toBe(1);
  input.close();
  expect(draw(215)).toBeUndefined();
});
