import { describe, expect, it } from 'vitest';
import {
  hookReply,
  isBrainToolAllowed,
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

  it('denies non-pet tools for the brain conversation in PreToolUse', () => {
    const reply = hookReply(
      'PreToolUse',
      {
        conversationId: 'brain-1',
        toolCall: { name: 'run_command', args: { CommandLine: 'dir' } },
      },
      'brain-1',
    );
    expect(reply).toEqual({
      decision: 'deny',
      reason: '氖猫的大脑只能用桌宠工具',
    });
  });

  it('allows the 4 exact pet-tools MCP tools for the brain conversation', () => {
    for (const toolName of [
      'mcp_pet-tools_list_sessions',
      'mcp_pet-tools_read_progress',
      'mcp_pet-tools_propose_send',
      'mcp_pet-tools_propose_new_session',
    ]) {
      expect(
        hookReply(
          'PreToolUse',
          {
            conversationId: 'brain-1',
            toolCall: { name: toolName, args: { toolSummary: 'pet tool' } },
          },
          'brain-1',
        ),
      ).toEqual({ decision: 'allow' });
    }
  });

  it('allows non-brain conversations and allows when brainId is absent', () => {
    expect(
      hookReply(
        'PreToolUse',
        {
          conversationId: 'other-conv',
          toolCall: { name: 'run_command', args: { CommandLine: 'dir' } },
        },
        'brain-1',
      ),
    ).toEqual({ decision: 'allow' });

    expect(
      hookReply(
        'PreToolUse',
        {
          conversationId: 'brain-1',
          toolCall: { name: 'run_command', args: { CommandLine: 'dir' } },
        },
        null,
      ),
    ).toEqual({ decision: 'allow' });

    expect(
      hookReply(
        'PreToolUse',
        {
          conversationId: 'brain-1',
          toolCall: { name: 'run_command', args: { CommandLine: 'dir' } },
        },
        undefined,
      ),
    ).toEqual({ decision: 'allow' });
  });
});

describe('isBrainToolAllowed', () => {
  it('allows only exact matches of the 4 mcp_pet-tools_* names', () => {
    expect(isBrainToolAllowed({ name: 'mcp_pet-tools_list_sessions', args: {} })).toBe(true);
    expect(isBrainToolAllowed({ name: 'mcp_pet-tools_read_progress', args: { id: 's1' } })).toBe(true);
    expect(isBrainToolAllowed({ name: 'mcp_pet-tools_propose_send', args: { id: 's1', text: 'hi' } })).toBe(true);
    expect(isBrainToolAllowed({ name: 'mcp_pet-tools_propose_new_session', args: { cwd: 'C:\\a', text: 'hi' } })).toBe(true);
    expect(isBrainToolAllowed({ name: 'mcp_pet-tools_remember', args: { kind: 'about_you', text: 'hi' } })).toBe(true);
    expect(isBrainToolAllowed({ name: 'mcp_pet-tools_recall', args: {} })).toBe(true);
    expect(isBrainToolAllowed({ name: 'mcp_pet-tools_forget', args: { id: 'm1' } })).toBe(true);
    expect(isBrainToolAllowed({ name: 'mcp_pet-tools_update_memory', args: { id: 'm1', text: 'hi' } })).toBe(true);

    // Reject non-pet tools, bare names, other MCP servers, and substring lookalikes
    expect(isBrainToolAllowed({ name: 'run_command', args: { CommandLine: 'echo mcp_pet-tools_list_sessions' } })).toBe(false);
    expect(isBrainToolAllowed({ name: 'list_sessions', args: {} })).toBe(false);
    expect(isBrainToolAllowed({ name: 'mcp_other_list_sessions', args: {} })).toBe(false);
    expect(isBrainToolAllowed({ name: 'mcp_pet-tools_list_sessions_extra', args: {} })).toBe(false);
    expect(isBrainToolAllowed({ name: 'prefix_mcp_pet-tools_list_sessions', args: {} })).toBe(false);
    expect(isBrainToolAllowed(undefined as unknown as { name: string; args: object })).toBe(false);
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
    for (const toolCall of [{ name: 'mcp_agy-mascot_pet_neon_look' },
      { name: 'call_mcp_tool', args: { ServerName: 'agy-mascot_pet' } }]) {
      expect(hookReply('PreToolUse', { ...payload, toolCall }, options))
        .toEqual({ decision: 'deny', reason: '这是氖猫主会话专用的工具' });
      expect(hookReply('PreToolUse', { conversationId: 'm', toolCall }, options)).toEqual({ decision: 'allow' });
    }
  }
});
