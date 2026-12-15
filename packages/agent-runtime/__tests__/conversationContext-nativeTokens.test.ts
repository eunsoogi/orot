import type {
  ContextTokenPiece,
  LanguageModelProvider,
  LanguageModelRequest,
} from '@orot/model-runtime';
import {
  conversationSummaryFits,
  createConversationSummarizer,
  nativeConversationSummaryFits,
  prepareConversationContext,
  type ConversationContextPorts,
  type ConversationSummaryBound,
} from '../src';
import { syntheticPorts, syntheticStore, syntheticTurns } from './conversationContext-fixtures';
import { makeProvider } from './multiAgent-external-evidence-fixtures';

const signal = () => new AbortController().signal;

/** Stands in for the on-device tokenizer: half a token per character of the
 * prompt and instructions, and one token for the empty tool list. */
function halfCounter() {
  const text = (request: LanguageModelRequest, system: boolean) =>
    request.messages
      .flatMap((message) =>
        'content' in message && (message.role === 'system') === system
          ? [String(message.content)]
          : [],
      )
      .join('\n');
  return {
    requestPieces: (request: LanguageModelRequest): ContextTokenPiece[] => [
      { kind: 'prompt', text: text(request, false) },
      { kind: 'instructions', text: text(request, true) },
      { kind: 'tools', value: [] },
    ],
    countPieces: jest.fn(async (pieces: readonly ContextTokenPiece[]) =>
      pieces.map((piece) =>
        piece.kind === 'tools' ? 1 : Math.ceil(('text' in piece ? piece.text : '').length / 2),
      ),
    ),
  };
}

function setup(counter = halfCounter()) {
  const made = makeProvider(['Synthetic summary.']);
  const provider: LanguageModelProvider = Object.assign(
    {
      ...made.provider,
      capabilities: {
        ...made.provider.capabilities,
        requestControls: ['maxOutputTokens' as const],
      },
    },
    { contextTokenCounter: counter },
  );
  const execution = {
    operationRunId: 'synthetic-local-run',
    providerId: provider.id,
    modelId: 'selected-local-model',
    recipient: 'on-device',
    remoteProcessing: false,
    allowedScope: { sourceKinds: [] },
    budget: {
      maxModelCalls: 1,
      maxToolCalls: 0,
      maxResearchCycles: 0,
      maxPayloadBytes: 64 * 1024,
      maxOutputTokens: 1024,
      timeoutMs: 5000,
      maxEvidenceItems: 0,
    },
  };
  const consent = { authorize: jest.fn(async () => 'authorized' as const) };
  return { provider, execution, consent, counter, requests: made.requests };
}

const native: ConversationSummaryBound = {
  contextWindowTokens: 4096,
  maxOutputTokens: 1024,
  nativeContextAdmission: true,
};
// About 2,500 Hangul characters: three estimated tokens each, half a native one.
const korean = { turns: syntheticTurns(1).map((t) => ({ ...t, answer: '가'.repeat(2500) })) };

test('a Korean summary request the estimate refuses is sized natively and sent', async () => {
  expect(conversationSummaryFits(korean, native)).toBe(false);
  const p = setup();
  await expect(nativeConversationSummaryFits(p.provider, korean, native)).resolves.toBe(true);
  const summarize = createConversationSummarizer({ ...p, bound: native });
  await expect(summarize(korean, signal())).resolves.toEqual({
    status: 'summary',
    text: 'Synthetic summary.',
  });
  expect(p.requests).toHaveLength(1);
  expect(p.counter.countPieces).toHaveBeenCalled();
});

test('a natively overflowing summary request is never sent', async () => {
  const huge = { turns: syntheticTurns(1).map((t) => ({ ...t, answer: '1'.repeat(8000) })) };
  const p = setup();
  await expect(nativeConversationSummaryFits(p.provider, huge, native)).resolves.toBe(false);
  const summarize = createConversationSummarizer({ ...p, bound: native });
  await expect(summarize(huge, signal())).resolves.toEqual({ status: 'over_budget' });
  expect(p.requests).toHaveLength(0);
});

test('without native admission, or when counting fails, the estimate decides as before', async () => {
  const estimated: ConversationSummaryBound = { contextWindowTokens: 4096, maxOutputTokens: 1024 };
  const failing = halfCounter();
  failing.countPieces.mockRejectedValue(new Error('unavailable'));
  for (const [p, bound] of [
    [setup(), estimated],
    [setup(failing), native],
  ] as const) {
    await expect(nativeConversationSummaryFits(p.provider, korean, bound)).resolves.toBeUndefined();
    const summarize = createConversationSummarizer({ ...p, bound });
    await expect(summarize(korean, signal())).resolves.toEqual({ status: 'over_budget' });
    expect(p.requests).toHaveLength(0);
  }
});

test('asynchronous budget ports reach the same plan as synchronous ones', async () => {
  const run = async (wrap: (ports: ConversationContextPorts) => ConversationContextPorts) => {
    const store = syntheticStore(syntheticTurns(20));
    const { ports } = syntheticPorts(store, { budgetBytes: 2400 });
    const sized = wrap({
      ...ports,
      fitsSummary: (input) => input.turns.length <= 6,
      summaryRoom: () => ({ room: 900, summaryTokens: 400 }),
    });
    return [
      await prepareConversationContext(sized, signal()),
      await prepareConversationContext(sized, signal()),
    ];
  };
  const sync = await run((ports) => ports);
  const async = await run((ports) => ({
    ...ports,
    fits: async (context) => ports.fits(context),
    fitsSummary: async (input) => ports.fitsSummary!(input),
    summaryRoom: async (latest) => ports.summaryRoom!(latest),
  }));
  expect(async).toEqual(sync);
  expect(sync[0]).toMatchObject({ status: 'fallback', reason: 'catching_up' });
});
