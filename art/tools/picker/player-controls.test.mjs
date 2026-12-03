import assert from 'node:assert/strict';
import { test } from 'node:test';
import { frameKeyDelta, seekRequestedFrame } from './player-controls.mjs';

test('字母和标点跳帧，Shift 跳十帧，重复按键继续累计', () => {
  const keys = [{ key: 'a', code: 'KeyA', direction: -1 }, { key: 'D', code: 'KeyD', direction: 1 },
    { key: '<', code: 'Comma', direction: -1 }, { key: '>', code: 'Period', direction: 1 }];
  for (const { key, code, direction } of keys) {
    assert.equal(frameKeyDelta({ key, code }), direction);
    assert.equal(frameKeyDelta({ key, code, shiftKey: true, repeat: true }), 10 * direction);
  }
  assert.equal(frameKeyDelta({ key: 'x', code: 'KeyX' }), 0);
});

test('文本输入、输入法、组合键和已处理的事件保留给浏览器', () => {
  for (const option of ['isComposing', 'ctrlKey', 'metaKey', 'altKey', 'defaultPrevented']) {
    assert.equal(frameKeyDelta({ key: 'a', [option]: true }), 0, option);
  }
  const editable = { isContentEditable: true };
  const textInput = { closest: () => ({}) };
  const otherControl = { closest: () => null };
  assert.equal(frameKeyDelta({ key: 'd', target: editable }), 0);
  assert.equal(frameKeyDelta({ key: 'a', target: textInput }), 0);
  assert.equal(frameKeyDelta({ key: 'd', target: otherControl }), 1);
});

test('连续请求等待当前寻帧结束，再跳到最新帧的中心', () => {
  const seeks = [];
  const video = {
    duration: 20,
    seeking: false,
    get currentTime() { return seeks.at(-1) ?? 0; },
    set currentTime(value) { seeks.push(value); this.seeking = true; },
  };
  for (const frame of [10, 11, 12, 13]) seekRequestedFrame(video, frame, 30);
  assert.deepEqual(seeks, [10.5 / 30]);
  video.seeking = false;
  seekRequestedFrame(video, 13, 30);
  video.seeking = false;
  seekRequestedFrame(video, 13, 30);
  assert.deepEqual(seeks, [10.5 / 30, 13.5 / 30]);
});
