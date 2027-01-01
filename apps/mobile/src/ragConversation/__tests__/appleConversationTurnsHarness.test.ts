import { installNativeModule } from '../../../test-support/installNativeModule';
import type { AppleNativeRequest } from '../../providers/apple/schema';
import {
  createAppleTurnNativeModule,
  HandWrittenRequestError,
} from '../testSupport/appleConversationTurns/appleTurnNativeModule';
import { measureTurn } from '../testSupport/appleConversationTurns/appleTurnReport';
import {
  APPLE_TURN_SCENARIOS,
  defineAppleTurnScenario,
} from '../testSupport/appleConversationTurns/appleTurnScenarios';
import {
  scriptedTransport,
  serializedOpeningExchange,
} from '../testSupport/appleConversationTurns/appleTurnScriptedTransport';

// Same provenance hook as the host benchmark: only the app's serializer output is admitted.
jest.mock('../../providers/apple/serializeRequest', () => {
  const actual = jest.requireActual('../../providers/apple/serializeRequest');
  const { trackAppleSerializer } = jest.requireActual(
    '../testSupport/appleConversationTurns/appleTurnNativeModule',
  );
  return trackAppleSerializer(actual);
});
jest.setTimeout(120_000);
test('the fixed scenario set is synthetic composer text and history only', () => {
  expect(APPLE_TURN_SCENARIOS.map(scenario => scenario.id)).toEqual([
    'ordinary',
    'health-lookup',
    'answer-before-evidence',
    'follow-up-2',
    'follow-up-6',
    'long-conversation',
    'live-1',
    'live-2',
    'live-3',
    'live-4',
    'live-5',
    'live-6',
  ]);
  const followUps = APPLE_TURN_SCENARIOS.filter(scenario =>
    scenario.id.startsWith('follow-up-'),
  );
  // Turn N carries N - 1 earlier exchanges of one conversation.
  expect(followUps.map(scenario => scenario.history.length)).toEqual([2, 10]);
  for (const handWritten of [
    { instructions: 'synthetic system text' },
    { prompt: 'synthetic prompt' },
    { messages: [] },
    { tools: [] },
  ])
    expect(() =>
      defineAppleTurnScenario({
        id: 'hand-written',
        title: 'Hand-written',
        question: '안녕하세요',
        history: [],
        ...handWritten,
      }),
    ).toThrow(TypeError);
  expect(() =>
    defineAppleTurnScenario({
      id: 'hand-written-history',
      title: 'Hand-written history',
      question: '안녕하세요',
      history: [{ role: 'system', content: 'synthetic system text' }],
    }),
  ).toThrow(TypeError);
});
test('a hand-written request never reaches the host', async () => {
  const { transport, payloads } = scriptedTransport();
  const native = createAppleTurnNativeModule(transport);
  const handWritten = {
    instructions: 'synthetic system text',
    prompt: 'synthetic prompt',
    mode: 'text',
    toolNames: [],
    nativeTools: [],
    nativeToolChoice: 'auto',
    nativeToolCalls: [],
    nativeToolResults: [],
  } satisfies AppleNativeRequest;
  await expect(native.module.generate(handWritten, 'hand-1')).rejects.toThrow(
    HandWrittenRequestError,
  );
  expect(() => native.module.startStream(handWritten, 'hand-2')).toThrow(
    HandWrittenRequestError,
  );
  expect(payloads).toEqual([]);
  expect(native.rejected()).toEqual(['hand-1', 'hand-2']);
});
test('the serialized combined opening requires independent review', async () => {
  const { transport, payloads, setReviewVerdict } = scriptedTransport();
  const native = createAppleTurnNativeModule(transport);
  const restore = installNativeModule(
    'AppleFoundationModelsModule',
    native.module,
  );
  try {
    // The shipping bridge reads the native module when it loads, so load it now.
    const { appleTurnServices, runAppleTurn } =
      require('../testSupport/appleConversationTurns/appleTurnRun') as typeof import('../testSupport/appleConversationTurns/appleTurnRun');
    const { withSyntheticHealthDatabase } =
      require('../../healthEvidence/healthContext/testSupport/healthToolLatency/healthToolLatency') as typeof import('../../healthEvidence/healthContext/testSupport/healthToolLatency/healthToolLatency');
    await withSyntheticHealthDatabase(30, async database => {
      const services = await appleTurnServices(database);
      const scenario = APPLE_TURN_SCENARIOS[0]!;
      for (const round of [1, 2]) {
        setReviewVerdict(round === 1 ? 'ALLOW' : 'DENY');
        payloads.splice(0);
        const outcome = await runAppleTurn(services, scenario, round);
        const load = { loadAverage: [1, 1, 1] as const, busiest: [] };
        const measured = measureTurn({
          scenario: scenario.id,
          round,
          outcome,
          bridge: native.take(),
          generations: await transport.drain(),
          loadBefore: load,
          loadAfter: load,
          diagnostics: [],
        });
        expect(measured.status).toBe('answer');
        expect(measured.stages).toEqual([
          'template_choice(propose_conversation_template)',
          'first_reply_review',
          'answer',
        ]);
        expect(serializedOpeningExchange(payloads)).toEqual({
          fields: expect.arrayContaining(['opening', 'openingLayout']),
          candidate: {
            request: scenario.question,
            candidate: '함께 살펴볼게요.',
          },
        });
        if (round === 2)
          expect(outcome.firstVisibleKind).not.toBe('first_reply');
        expect(measured.modelRequests).toBe(payloads.length);
        expect(measured.uncachedInputTokens).toBe(6 * payloads.length);
      }

      // Admission counts the complete shipping answer wire, not isolated
      // history fragments. Keep the original ordered dialogue and count the
      // exact serialized prompt once, without double-counting its exchanges.
      // No session is kept here; a kept one is never counted (appleKeptConversationTurns).
      const count = jest.spyOn(transport, 'countTokens');
      for (const followUp of APPLE_TURN_SCENARIOS.filter(
        s => s.history.length && s.id !== 'long-conversation',
      )) {
        payloads.splice(0);
        expect((await runAppleTurn(services, followUp, 1)).status).toBe(
          'answer',
        );
        const answers = payloads.filter(
          payload => payload.nativeResponseSchema,
        );
        expect(answers).toHaveLength(1);
        const prompt = answers[0]!.prompt;
        const prompts = count.mock.calls.flatMap(([pieces]) =>
          pieces.flatMap(piece =>
            piece.kind === 'prompt' ? [piece.text] : [],
          ),
        );
        expect(prompts.filter(text => text === prompt)).toEqual([prompt]);
        const exchanges = prompt
          .split('\n')
          .filter(line => line.startsWith('app: {"previousConversation":'))
          .map(line => JSON.parse(line.slice('app: '.length)) as unknown);
        const expected = followUp.history.flatMap((turn, i, history) =>
          turn.role === 'user'
            ? [
                {
                  previousConversation: {
                    startIndex: i,
                    messages: [
                      turn,
                      { role: 'assistant', content: expect.any(String) },
                    ],
                  },
                  priorDialogue: {
                    indexes: [i / 2],
                    entries: [
                      {
                        questionFromPreviousConversation: i,
                        answer: history[i + 1]!.content,
                      },
                    ],
                  },
                },
              ]
            : [],
        );
        expect(exchanges).toEqual(expected);
        expect(native.counting().failed).toBe(0);
        native.take();
        await transport.drain();
      }
    });
    expect(native.rejected()).toEqual([]);
  } finally {
    restore();
  }
});
