import type { LanguageModelRequest } from '@orot/model-runtime';
import { planConversationRequestSize } from '../src/multiAgent/conversationRequestSizing';

/** The synthetic token counts below are controlled planning fixtures, not SDK measurements. */
export function fixture(read: boolean, history: boolean) {
  const system = { role: 'system' as const, content: 'Conversation policy' };
  const earlier = Array.from({ length: history ? 5 : 0 }, (_, n) => ({
    role: 'user' as const,
    content: `Earlier exchange ${n + 1}`,
  }));
  const question = { role: 'user' as const, content: 'Two weeks of sleep' };
  const pairs = read
    ? [
        {
          role: 'assistant' as const,
          content: '',
          toolCalls: [{ id: 'sleep', name: 'health', arguments: { days: 14 } }],
        },
        {
          role: 'tool' as const,
          toolCallId: 'sleep',
          result: {
            rows: Array.from({ length: 14 }, (_, n) => ({ date: n + 1, minutes: 420 + n })),
          },
        },
      ]
    : [];
  const original: LanguageModelRequest = {
    messages: [system, ...earlier, question, ...pairs],
    conversationPrefix: { hasHistory: history, historyBlocks: earlier.length },
    responseFormat: { name: 'result', schema: { type: 'object', properties: {} } },
    maxOutputTokens: 20000,
    tools: [
      {
        name: 'health',
        description: 'Read actual sleep rows',
        inputSchema: { type: 'object', properties: {} },
      },
    ],
  };
  const minimum: LanguageModelRequest = {
    ...original,
    conversationPrefix: { hasHistory: history, historyBlocks: Math.min(earlier.length, 4) },
    messages: [system, ...earlier.slice(-4), question, ...pairs],
  };
  const compacted: LanguageModelRequest = {
    ...minimum,
    messages: [
      system,
      { role: 'user', content: 'Summary of first exchange' },
      ...earlier.slice(-4),
      question,
      ...pairs,
    ],
  };
  const final: LanguageModelRequest = {
    ...original,
    messages: [
      ...original.messages,
      { role: 'user', content: 'Answer from checked evidence; no more tools.' },
    ],
    toolChoice: 'none',
  };
  return { original, minimum, compacted, final, pairs, earlier };
}

export function planFixture(
  input: ReturnType<typeof fixture>,
  counts: Map<LanguageModelRequest, number>,
  window: number | undefined,
  read: boolean,
  compactPossible: boolean,
) {
  const counter = jest.fn(async (request: LanguageModelRequest) => counts.get(request));
  const compact = jest.fn(async () => input.compacted);
  const closed = jest.fn(() => input.final);
  return {
    counter,
    compact,
    closed,
    plan: () =>
      planConversationRequestSize({
        request: input.original,
        window,
        count: counter,
        ...(compactPossible
          ? { compaction: { minimum: async () => input.minimum, prepare: compact } }
          : {}),
        ...(read ? { finalAnswer: closed } : {}),
      }),
  };
}
