import { describe, expect, it } from 'vitest';
import {
  hookReply,
  toBridgeEvent,
  toolLabel,
} from '../../plugin/scripts/bridge-core.mjs';

describe('toBridgeEvent', () => {
  it('maps desktop PostToolUse with read_file correctly', () => {
    const ev = toBridgeEvent(
      'PostToolUse',
      {
        conversationId: 'c1',
        artifactDirectoryPath: 'C:\\Users\\x\\.gemini\\antigravity\\brain\\c1',
        transcriptPath:
          'C:\\Users\\x\\.gemini\\antigravity\\brain\\c1\\.system_generated\\logs\\transcript_full.jsonl',
        toolCall: {
          id: 't1',
          name: 'read_file',
          args: { Path: 'C:\\a\\b\\server.mjs' },
        },
        error: '',
      },
      5,
    );

    expect(ev).toEqual({
      ev: 'PostToolUse',
      conversationId: 'c1',
      t: 5,
      store: 'desktop',
      transcriptPath:
        'C:\\Users\\x\\.gemini\\antigravity\\brain\\c1\\.system_generated\\logs\\transcript_full.jsonl',
      tool: {
        id: 't1',
        name: 'read_file',
        label: '读 server.mjs',
      },
    });
  });

  it('detects cli and unknown store from artifactDirectoryPath', () => {
    const cliEv = toBridgeEvent(
      'SessionStart',
      {
        conversationId: 'c-cli',
        artifactDirectoryPath:
          'C:\\Users\\x\\.gemini\\antigravity-cli\\brain\\c-cli',
      },
      10,
    );
    expect(cliEv?.store).toBe('cli');

    const unknownEv = toBridgeEvent(
      'SessionStart',
      {
        conversationId: 'c-unk',
        artifactDirectoryPath: 'C:\\temp\\other\\brain\\c-unk',
      },
      11,
    );
    expect(unknownEv?.store).toBe('unknown');

    const missingPathEv = toBridgeEvent(
      'SessionStart',
      { conversationId: 'c-none' },
      12,
    );
    expect(missingPathEv?.store).toBe('unknown');
  });

  it('returns null when conversationId is missing', () => {
    expect(toBridgeEvent('PreInvocation', {}, 1)).toBeNull();
    expect(toBridgeEvent('PreInvocation', { conversationId: '' }, 1)).toBeNull();
    expect(toBridgeEvent('PreInvocation', null as unknown as object, 1)).toBeNull();
  });

  it('truncates lastUserInput to 200 characters', () => {
    const longInput = '你'.repeat(500);
    const ev = toBridgeEvent(
      'PreInvocation',
      {
        conversationId: 'c2',
        lastUserInput: longInput,
      },
      20,
    );
    expect(ev?.lastUserInput).toBe('你'.repeat(200));
    expect(ev?.lastUserInput?.length).toBe(200);
  });

  it('preserves Stop fields and omits empty error string', () => {
    const okStop = toBridgeEvent(
      'Stop',
      {
        conversationId: 'c3',
        artifactDirectoryPath:
          'C:\\Users\\x\\.gemini\\antigravity-cli\\brain\\c3',
        error: '',
        terminationReason: 'NO_TOOL_CALL',
        fullyIdle: true,
      },
      30,
    );
    expect(okStop).toEqual({
      ev: 'Stop',
      conversationId: 'c3',
      t: 30,
      store: 'cli',
      terminationReason: 'NO_TOOL_CALL',
      fullyIdle: true,
    });

    const errStop = toBridgeEvent(
      'Stop',
      {
        conversationId: 'c4',
        error: 'rate limit exceeded',
        terminationReason: 'ERROR',
        fullyIdle: true,
      },
      31,
    );
    expect(errStop?.error).toBe('rate limit exceeded');
    expect(errStop?.terminationReason).toBe('ERROR');
    expect(errStop?.fullyIdle).toBe(true);
  });
});

describe('toolLabel', () => {
  it('formats run_command with prefix and <= 60 chars', () => {
    const longCmd =
      'npm test -- --watch=false ' + '很长很长'.repeat(20);
    const label = toolLabel('run_command', { CommandLine: longCmd });
    expect(label.startsWith('运行 ')).toBe(true);
    expect(label.length).toBeLessThanOrEqual(60);
  });

  it('formats search_web using query arg', () => {
    expect(toolLabel('search_web', { query: 'electron click through' })).toBe(
      '搜索 electron click through',
    );
  });

  it('formats file read/write/edit tools using real arg names', () => {
    expect(toolLabel('read_file', { Path: 'C:\\a\\b\\server.mjs' })).toBe(
      '读 server.mjs',
    );
    expect(toolLabel('view_file', { AbsolutePath: 'C:\\a\\b\\index.ts' })).toBe(
      '读 index.ts',
    );
    expect(toolLabel('write_file', { Path: 'C:\\a\\b\\out.ts' })).toBe(
      '写 out.ts',
    );
    expect(toolLabel('write_to_file', { TargetFile: 'C:\\a\\b\\new.ts' })).toBe(
      '写 new.ts',
    );
    expect(toolLabel('edit_file', { Path: 'C:\\a\\b\\edit.ts' })).toBe(
      '改 edit.ts',
    );
    expect(
      toolLabel('replace_file_content', { TargetFile: 'C:\\a\\b\\rep.ts' }),
    ).toBe('改 rep.ts');
    expect(
      toolLabel('multi_replace_file_content', { TargetFile: 'C:\\a\\b\\m.ts' }),
    ).toBe('改 m.ts');
  });

  it('falls back to tool name for unknown tools', () => {
    expect(toolLabel('custom_mystery_tool', { foo: 'bar' })).toBe(
      'custom_mystery_tool',
    );
  });
});

describe('hookReply', () => {
  it('returns exact expected reply for each hook event', () => {
    expect(hookReply('PreToolUse')).toEqual({ decision: 'allow' });
    expect(hookReply('Stop')).toEqual({ decision: 'stop' });
    expect(hookReply('SessionStart')).toEqual({});
    expect(hookReply('PostToolUse')).toEqual({});
    expect(hookReply('PreInvocation')).toEqual({});
    expect(hookReply('PostInvocation')).toEqual({});
  });

});

it('limits injection and both pet tool call formats to the main root', () => {
  const options = { mainId: 'm', injectSteps: [{ userMessage: 'hi' }] };
  expect(toBridgeEvent('Stop', { conversationId: 'c', rootConversationId: 'm', invocationNum: 2 }))
    .toMatchObject({ rootConversationId: 'm', invocationNum: 2 });
  expect(hookReply('PreInvocation', { conversationId: 'm' }, options)).toEqual({ injectSteps: options.injectSteps });
  for (const payload of [{ conversationId: 'c', rootConversationId: 'm' }, { conversationId: 'x' },
    { conversationId: 'm', rootConversationId: 'x' }]) {
    expect(hookReply('PreInvocation', payload, options)).toEqual({});
    for(const name of ['kimine_summon_panel','kimine_pet_control']){
      for(const toolCall of [{name:'mcp_agy-kimine_pet_'+name},{name:'call_mcp_tool',args:{ServerName:'agy-kimine_pet',ToolName:name}}])
        expect(hookReply('PreToolUse',{...payload,toolCall},options)).toEqual({decision:'allow'});
    }
    for (const toolCall of [{name:'mcp_agy-kimine_pet_kimine_say'},{name:'mcp_agy-kimine_pet_kimine_forget'},{ name: 'mcp_agy-kimine_pet_kimine_look' },
      { name: 'call_mcp_tool', args: { ServerName: 'agy-kimine_pet' } }]) {
      expect(hookReply('PreToolUse', { ...payload, toolCall }, options))
        .toEqual({ decision: 'deny', reason: '这是基米奈主会话专用的工具' });
      expect(hookReply('PreToolUse', { conversationId: 'm', toolCall }, options)).toEqual({ decision: 'allow' });
    }
  }
});

describe('toBridgeEvent memoryCall whitelist', () => {
  const cases: Array<{ name: string; raw: Record<string, unknown>; expected: Record<string, unknown> }> = [
    {
      name: 'kimine_say',
      raw: { kind: 'say', text: '早上好', face: 'smile', toolSummary: '让基米奈说话', hostMeta: { id: 1 }, extraFlag: true },
      expected: { kind: 'say', text: '早上好', face: 'smile' },
    },
    {
      name: 'kimine_look',
      raw: { toolSummary: '看一眼屏幕', hostMeta: 'x', extraFlag: 42 },
      expected: {},
    },
    {
      name: 'kimine_recall',
      raw: { query: '布丁', from: '2026-01-01', to: undefined, toolSummary: '查记忆', hostMeta: true, extraFlag: 'drop' },
      expected: { query: '布丁', from: '2026-01-01' },
    },
    {
      name: 'kimine_remember',
      raw: { kind: 'about_you', text: '喜欢烤布蕾', face: 'smile', toolSummary: '记下来', hostMeta: 1, extraFlag: 2 },
      expected: { kind: 'about_you', text: '喜欢烤布蕾' },
    },
    {
      name: 'kimine_update_memory',
      raw: { id: 'm1', text: '喜欢果冻', kind: 'diary', toolSummary: '改记忆', hostMeta: 'a', extraFlag: 'b' },
      expected: { id: 'm1', text: '喜欢果冻' },
    },
    {
      name: 'kimine_forget',
      raw: { id: 'm1', text: 'extra', toolSummary: '忘掉', hostMeta: {}, extraFlag: [] },
      expected: { id: 'm1' },
    },
  ];

  it('keeps only declared args for all 6 tools in both direct and wrapped formats', () => {
    for (const c of cases) {
      const direct = toBridgeEvent('PreToolUse', {
        conversationId: 'm',
        rootConversationId: 'm',
        toolCall: { name: 'mcp_agy-kimine_pet_' + c.name, args: c.raw },
      }, 100);
      expect(direct?.memoryCall).toEqual({ name: c.name, args: c.expected });

      const wrappedObj = toBridgeEvent('PreToolUse', {
        conversationId: 'm',
        rootConversationId: 'm',
        toolCall: { name: 'call_mcp_tool', args: { ServerName: 'agy-kimine_pet', ToolName: c.name, Arguments: c.raw } },
      }, 100);
      expect(wrappedObj?.memoryCall).toEqual({ name: c.name, args: c.expected });

      const wrappedStr = toBridgeEvent('PreToolUse', {
        conversationId: 'm',
        rootConversationId: 'm',
        toolCall: { name: 'call_mcp_tool', args: { ServerName: 'agy-kimine_pet', ToolName: c.name, Arguments: JSON.stringify(c.raw) } },
      }, 100);
      expect(wrappedStr?.memoryCall).toEqual({ name: c.name, args: c.expected });
    }
  });

  it('drops non-plain args and ignores unknown tool names', () => {
    for (const badArgs of [[], 'not-json', '[]', '123', 42, true]) {
      const direct = toBridgeEvent('PreToolUse', {
        conversationId: 'm',
        toolCall: { name: 'mcp_agy-kimine_pet_kimine_look', args: badArgs },
      }, 1);
      expect(direct?.memoryCall).toBeUndefined();

      const wrapped = toBridgeEvent('PreToolUse', {
        conversationId: 'm',
        toolCall: { name: 'call_mcp_tool', args: { ServerName: 'agy-kimine_pet', ToolName: 'kimine_look', Arguments: badArgs } },
      }, 1);
      expect(wrapped?.memoryCall).toBeUndefined();
    }

    for (const badName of ['kimine_pet_control', 'kimine_summon_panel', 'toString', 'constructor', '__proto__', 'unknown']) {
      const direct = toBridgeEvent('PreToolUse', {
        conversationId: 'm',
        toolCall: { name: 'mcp_agy-kimine_pet_' + badName, args: {} },
      }, 1);
      expect(direct?.memoryCall).toBeUndefined();
    }
  });

  it('defaults omitted args to empty object for direct and wrapped calls', () => {
    const direct = toBridgeEvent('PreToolUse', {
      conversationId: 'm',
      toolCall: { name: 'mcp_agy-kimine_pet_kimine_look' },
    }, 1);
    expect(direct?.memoryCall).toEqual({ name: 'kimine_look', args: {} });

    const wrapped = toBridgeEvent('PreToolUse', {
      conversationId: 'm',
      toolCall: { name: 'call_mcp_tool', args: { ServerName: 'agy-kimine_pet', ToolName: 'kimine_recall' } },
    }, 1);
    expect(wrapped?.memoryCall).toEqual({ name: 'kimine_recall', args: {} });
  });
});
