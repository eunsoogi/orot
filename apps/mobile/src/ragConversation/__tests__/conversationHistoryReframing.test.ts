import type { LanguageModelRequest } from '@orot/model-runtime';
import {
  reframeConversationHistory,
  currentConversationRequest,
} from '../../../../../packages/agent-runtime/src/multiAgent/conversationHistorySizing';
import { splitConversationTurn } from '../conversationRequestHistory';
import { measuredContextOwner } from '../conversationMeasuredContext';
import type { MeasuredHistoryOwner } from '../../aiFeatures/integration/measuredConversationHistory';

const proof = measuredContextOwner({}, {
  current: () => ({}),
  minimum: async () => undefined,
  prepare: async () => undefined,
} as unknown as MeasuredHistoryOwner).historyEnvelope;
const history = Array.from({ length: 5 }, (_, n) => ({
  question: `synthetic question ${n}`,
  answer: `synthetic answer ${n}`,
}));
const envelope = (
  turns = history,
  summary?: string,
  question = 'current',
  evidence = ['exact row'],
) =>
  JSON.stringify({
    ...(summary === undefined ? {} : { priorDialogueSummary: summary }),
    previousConversation: turns.map(turn => ({
      role: 'user',
      content: turn.question,
    })),
    priorDialogue: turns,
    question,
    evidence,
    coverage: [],
  });

function request(content: string, ordered: boolean): LanguageModelRequest {
  const split = splitConversationTurn(content);
  return {
    messages: [
      { role: 'system', content: 'Synthetic exact task policy' },
      ...(ordered
        ? [...split.history!, split.turn].map(messageContent => ({
            role: 'user' as const,
            content: messageContent,
          }))
        : [{ role: 'user' as const, content }]),
    ],
    ...(ordered
      ? {
          conversationPrefix: {
            hasHistory: true,
            historyBlocks: split.history!.length,
          },
        }
      : {}),
    maxOutputTokens: 12345,
    responseFormat: { name: 'answer', schema: { type: 'object' } },
  };
}

test.each([false, true])(
  'exact history framing keeps receipt, steering and every nonhistory task field (ordered=%s)',
  ordered => {
    const base = request(envelope(), ordered);
    const candidate = request(
      envelope(history.slice(1), 'Earlier summary'),
      ordered,
    );
    const suffix = [
      {
        role: 'assistant' as const,
        content: '',
        toolCalls: [{ id: 'read', name: 'health', arguments: {} }],
      },
      {
        role: 'tool' as const,
        toolCallId: 'read',
        result: { rows: ['complete checked data'] },
      },
      { role: 'user' as const, content: 'Use plain words' },
    ];
    const actual = {
      ...base,
      tools: [
        {
          name: 'health',
          description: 'Read only',
          inputSchema: { type: 'object' },
        },
      ],
      messages: [...base.messages, ...suffix],
    };
    const framed = reframeConversationHistory(base, actual, candidate, proof);
    expect(framed).toEqual({
      ...actual,
      ...(ordered ? { conversationPrefix: candidate.conversationPrefix } : {}),
      messages: [...candidate.messages, ...suffix],
    });
    const active = {
      originalBase: base,
      base: candidate,
      historyEnvelope: proof,
      build: async () => undefined,
      accept() {},
    };
    expect(
      Object.prototype.hasOwnProperty.call(framed, 'conversationPrefix'),
    ).toBe(ordered);
    expect(currentConversationRequest(active, actual)).toEqual(framed);
    expect(currentConversationRequest(active, framed!)).toEqual(framed);
    for (const changed of [
      request(
        envelope(history.slice(1), 'Earlier summary', 'different question'),
        ordered,
      ),
      request(
        envelope(history.slice(1), 'Earlier summary', 'current', [
          'changed evidence',
        ]),
        ordered,
      ),
      { ...candidate, maxOutputTokens: 1 },
    ])
      expect(
        reframeConversationHistory(base, actual, changed, proof),
      ).toBeUndefined();
    expect(
      reframeConversationHistory(
        base,
        {
          ...actual,
          messages: [
            ...actual.messages.slice(0, 1),
            ...candidate.messages.slice(1),
            ...suffix,
          ],
        },
        candidate,
        proof,
      ),
    ).toBeUndefined();
  },
);

test('an ambiguous second untrusted task-looking message cannot become the unsplit history owner', () => {
  const base = request(envelope(), false);
  const candidate = request(
    envelope(history.slice(1), 'Earlier summary'),
    false,
  );
  const actual = {
    ...base,
    messages: [
      ...base.messages,
      { role: 'user' as const, content: envelope() },
    ],
  };
  expect(
    reframeConversationHistory(base, actual, candidate, proof),
  ).toBeUndefined();
});
