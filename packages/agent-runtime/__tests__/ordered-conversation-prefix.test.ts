import { AIMessage, ToolMessage } from '@langchain/core/messages';
import type { LanguageModelMessage, LanguageModelRequest } from '@orot/model-runtime';
import { filterToolHistory, toolPromptMessages } from '../src/multiAgent/nativeToolMessages';
import { observePromptCache } from '../src/multiAgent/promptCacheObservation';
import type { ModelStageObserver } from '../src/multiAgent/modelStageDiagnostics';

const policy: LanguageModelMessage = { role: 'system', content: 'Synthetic policy.' };
const history: LanguageModelMessage = { role: 'user', content: 'Synthetic history.' };
const capacity: LanguageModelMessage = { role: 'user', content: 'Synthetic capacity.' };
const question: LanguageModelMessage = { role: 'user', content: 'Synthetic question.' };
const call = (id: string, name: string) => [
  new AIMessage({ content: '', tool_calls: [{ id, name, args: {}, type: 'tool_call' }] }),
  new ToolMessage({ tool_call_id: id, content: '{"ok":true}' }),
];
const allowed = new Set(['read_records', 'read_notes']);

function ordered(hasHistory: boolean): LanguageModelRequest {
  return {
    messages: [policy, ...(hasHistory ? [history] : []), capacity, question],
    conversationPrefix: { hasHistory },
  };
}

describe('ordered Conversation request messages', () => {
  it('puts invariant tool policy first and changing guidance after history', () => {
    const messages = toolPromptMessages(ordered(true), undefined, false, undefined, allowed);
    expect(messages.map((message) => message.role === 'system' || message.content)).toEqual([
      true,
      true,
      'Synthetic history.',
      'The tool budget is exhausted. Answer only from returned evidence, or state that it is insufficient.',
      'Synthetic capacity.',
      'Synthetic question.',
    ]);
  });

  it('keeps the system block identical across first call, continuation, budget stop and next turn', () => {
    const system = (messages: readonly LanguageModelMessage[]) =>
      JSON.stringify(messages.filter((message) => message.role === 'system'));
    const firstCall = toolPromptMessages(
      ordered(false),
      undefined,
      true,
      'personal_records',
      allowed,
    );
    const continued = toolPromptMessages(
      ordered(false),
      call('c1', 'read_records'),
      true,
      undefined,
      allowed,
    );
    const stopped = toolPromptMessages(
      ordered(false),
      call('c1', 'read_records'),
      false,
      undefined,
      allowed,
    );
    const nextTurn = toolPromptMessages(ordered(true), undefined, true, undefined, allowed);
    expect(new Set([firstCall, continued, stopped, nextTurn].map(system)).size).toBe(1);
    // Continuation appends after the same leading messages.
    expect(continued.slice(0, firstCall.length - 1)).toEqual(
      firstCall.filter((message) => !String(message.content).startsWith('The task needs')),
    );
  });

  it('omits the tool policy when no tool is authorized', () => {
    const messages = toolPromptMessages(ordered(false), undefined, false, undefined, new Set());
    expect(messages.filter((message) => message.role === 'system')).toEqual([policy]);
  });

  it('keeps the legacy layout for requests without an ordered boundary', () => {
    const legacy = { messages: [policy, question] };
    const messages = toolPromptMessages(legacy, undefined, true, undefined, allowed);
    expect(messages.slice(0, 2)).toEqual([policy, question]);
    expect(messages[2]?.role).toBe('system');
  });

  it('removes a revoked tool call together with its result', () => {
    const messages = toolPromptMessages(
      ordered(false),
      [...call('c1', 'read_records'), ...call('c2', 'read_revoked')],
      true,
      undefined,
      allowed,
    );
    const text = JSON.stringify(messages);
    expect(text).toContain('c1');
    expect(text).not.toContain('c2');
    expect(text).not.toContain('read_revoked');
    expect(
      filterToolHistory(
        [
          { role: 'assistant', content: '', toolCalls: [{ id: 'x', name: 'gone', arguments: {} }] },
          { role: 'tool', toolCallId: 'x', result: 'secret' },
          question,
        ],
        (name) => name !== 'gone',
      ),
    ).toEqual([question]);
  });
});

describe('prompt cache diagnostics', () => {
  const usage = { inputTokens: 100, outputTokens: 1, totalTokens: 101 };
  const observer = () => {
    const stages: string[] = [];
    const counts: unknown[] = [];
    const fn = ((stage: string) => {
      stages.push(stage);
    }) as ModelStageObserver;
    fn.cacheUsage = (read, creation) => {
      counts.push([read, creation]);
    };
    return { fn, stages, counts };
  };

  it.each([
    [{ ...usage, cachedInputTokens: 0, cacheCreationInputTokens: 40 }, [[0, 40]]],
    [{ ...usage, cachedInputTokens: 60 }, [[60, undefined]]],
    [usage, []],
    [{ ...usage, cachedInputTokens: 101 }, []],
    [undefined, []],
  ])('forwards only valid reported numbers (%#)', (reported, expected) => {
    const { fn, stages, counts } = observer();
    observePromptCache(fn, { toolCalling: true } as never, reported);
    expect(counts).toEqual(expected);
    expect(stages).toEqual([]);
  });

  it('never fails the answer when the diagnostic observer throws', () => {
    const fn = (() => undefined) as ModelStageObserver;
    fn.cacheUsage = () => {
      throw new Error('synthetic');
    };
    expect(() =>
      observePromptCache(fn, { toolCalling: true } as never, { ...usage, cachedInputTokens: 1 }),
    ).not.toThrow();
    fn.cacheUsage = () => Promise.reject(new Error('synthetic'));
    expect(() =>
      observePromptCache(fn, { toolCalling: true } as never, { ...usage, cachedInputTokens: 1 }),
    ).not.toThrow();
  });
});
