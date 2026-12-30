// @vitest-environment happy-dom
import { it, expect, vi } from 'vitest';
import { ChatHistoryPanel } from '../src/renderer/ui/history.js';
import { InputBubble } from '../src/renderer/ui/input.js';
import { SpeechBubble } from '../src/renderer/ui/speech.js';
import { buildContextMenuModel } from '../src/renderer/ui/context-menu.js';
import { plainText } from '../src/renderer/ui/plain-text.js';
import type { MenuState } from '../src/shared/types.js';

it('routes literal @ text to the binding alone and exposes retry', () => {
  const onMain = vi.fn(), onRetry = vi.fn();
  const input = new InputBubble({ onMain, onRetry, onChoose:vi.fn(),
    onOpenChange: vi.fn(), onLayoutChange: vi.fn() });
  input.setMain({ bound: { conversationId: 'a', title: '主', boundAt: 1 }, online: true,
    delivery: 'failed', failedId: 'message' });
  input.open();
  input.element.querySelector<HTMLButtonElement>('.px-input-notice button')!.click();
  expect(onRetry).toHaveBeenCalledWith('message');
  input.element.querySelector('input')!.value = '@1号 文本';
  input.element.querySelector<HTMLButtonElement>('.px-send-btn')!.click();
  expect(onMain).toHaveBeenCalledWith('a', '@1号 文本');
});

it('expands long replies and visually separates inner speech', () => {
  const speech = new SpeechBubble({ onClick: vi.fn(), onIgnored: vi.fn(), onLayoutChange: vi.fn() });
  const open = vi.fn();
  speech.showMain('os', '想法');
  expect(speech.element.textContent).toContain('心声');
  speech.showMain('reply', '猫'.repeat(100), open);
  expect(speech.element.textContent).toContain('猫'.repeat(60) + '…');
  expect(speech.element.textContent).not.toContain('心声');
  speech.element.click();
  expect(open).toHaveBeenCalled();
});

it('lists candidates and unbind in the pixel menu', () => {
  const model = buildContextMenuModel({ mainCandidates: [{ id: 'x', title: '标题', updatedAt: 10 }] } as MenuState);
  expect(model.find(e => e.id === 'mainSession')).toMatchObject({ children: [
    { action: 'bindMain:x', label: expect.stringContaining('标题') }, { label: '不绑定', action: 'bindMain:' },
  ] });
});

it('drops markdown marks but keeps code and ordinary symbols', () => {
  expect(plainText('## 结果\n- 数字 `7`\n- **重点** [链接](https://a.b)')).toBe('结果\n· 数字 7\n· 重点 链接');
  expect(plainText('看\n```ts\nconst a = `**x**`;\n```\n好')).toBe('看\nconst a = `**x**`;\n好');
  expect(plainText('2 * 3 * 4，a_b_c，100% <标签>')).toBe('2 * 3 * 4，a_b_c，100% <标签>');
});

it('keeps a literal draft through choosing a main conversation without auto-sending',()=>{
  const onMain=vi.fn(),onChoose=vi.fn();
  const input=new InputBubble({onMain,onChoose,onLayoutChange:vi.fn(),onOpenChange:vi.fn()});
  input.open();
  const draft=input.element.querySelector('input')!;
  draft.value='帮我看看 @2号';
  const send=input.element.querySelector<HTMLButtonElement>('.px-send-btn')!;
  send.click();
  expect(onChoose).toHaveBeenCalledOnce();
  input.close();
  input.setMain({bound:{conversationId:'new',boundAt:123,title:'工作'},online:true,delivery:'idle'});
  input.open();
  expect(draft.value).toBe('帮我看看 @2号');
  expect(onMain).not.toHaveBeenCalled();
  send.click();
  expect(onMain).toHaveBeenCalledExactlyOnceWith('new','帮我看看 @2号');
});

it('isolates read-only legacy entries from current full replies and thoughts',()=>{
  const onClear=vi.fn(),onSwitch=vi.fn();
  const h=new ChatHistoryPanel({onClear,onSwitch,onLayoutChange:vi.fn()});
  const old={ts:1,role:'user' as const,kind:'chat' as const,text:'以前'};
  h.open([old],true);
  h.clearBtn.click();h.clearBtn.click();
  expect(onClear).not.toHaveBeenCalled();
  h.appendEntry({...old,text:'新消息'});
  expect(h.element.textContent).not.toContain('新消息');
  h.open([{...old,role:'cat',kind:'os',text:'想法'},{...old,role:'cat',text:'正文'.repeat(3000)}]);
  expect(h.element.textContent).toContain('心声');
  expect(h.element.textContent).toContain('正文'.repeat(3000));
  expect(h.element.querySelector('.px-history-list')!.textContent).not.toContain('以前');
});
