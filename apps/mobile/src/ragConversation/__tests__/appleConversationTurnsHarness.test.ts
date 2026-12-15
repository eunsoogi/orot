import { NativeModules } from 'react-native';
import type { AppleNativeRequest } from '../../providers/apple/schema';
import {
  createAppleTurnNativeModule,
  HandWrittenRequestError,
} from '../testSupport/appleConversationTurns/appleTurnNativeModule';
import {
  measureTurn,
  summarize,
} from '../testSupport/appleConversationTurns/appleTurnReport';
import { formatAppleTurnReport } from '../testSupport/appleConversationTurns/appleTurnReportFormat';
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
  const previous = NativeModules.AppleFoundationModelsModule;
  NativeModules.AppleFoundationModelsModule = native.module;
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

      // The app counts stored exchanges once and caches the common prefix.
      const count = jest.spyOn(transport, 'countTokens');
      for (const followUp of APPLE_TURN_SCENARIOS.filter(
        s => s.history.length,
      )) {
        await runAppleTurn(services, followUp, 1);
        const prompts = count.mock.calls.flatMap(([pieces]) =>
          pieces.flatMap(piece =>
            piece.kind === 'prompt' ? [piece.text] : [],
          ),
        );
        const expected = followUp.history.flatMap((turn, i, history) =>
          turn.role === 'user'
            ? [
                JSON.stringify({
                  question: turn.content,
                  answer: history[i + 1]!.content,
                }),
              ]
            : [],
        );
        expect(prompts.filter(text => expected.includes(text))).toEqual(
          expected,
        );
        expect(native.counting().failed).toBe(0);
        native.take();
        await transport.drain();
      }
    });
    expect(native.rejected()).toEqual([]);
  } finally {
    NativeModules.AppleFoundationModelsModule = previous;
  }
});
test('the report gives per-turn medians and per-request token parts', () => {
  const load = { loadAverage: [2, 2, 2] as const, busiest: [] };
  const turn = (round: number, finishedAt: number) =>
    measureTurn({
      scenario: 'ordinary',
      round,
      outcome: {
        status: 'answer',
        startedAt: 0,
        firstVisibleAt: 100 * round,
        firstVisibleKind: 'first_reply',
        finishedAt,
      },
      bridge: [
        {
          requestId: `r${round}`,
          method: 'stream',
          stage: 'answer',
          tools: [],
          hasSchema: true,
          startedAt: 0,
          endedAt: finishedAt,
          outcome: 'complete',
        },
      ],
      generations: [
        {
          index: round,
          sessionId: 'synthetic-session',
          bridgeRequestId: `r${round}`,
          route: 'plain',
          toolCount: 0,
          hasSchema: true,
          startedAt: 0,
          firstTokenAt: 50,
          endedAt: finishedAt,
          usage: { input: 1000 * round, cached: 100, output: 20, reasoning: 0 },
          nativeTokens: {
            instructions: 600,
            prompt: 200,
            tools: 0,
            schema: 150,
          },
        },
      ],
      loadBefore: load,
      loadAfter: load,
      diagnostics: [],
    });
  const turns = [turn(1, 1000), turn(2, 3000), turn(3, 2000)];
  expect(turns.map(t => t.requests[0]?.generations[0])).toMatchObject(
    [1, 2, 3].map(index => ({ index, sessionId: 'synthetic-session' })),
  );
  const [summary] = summarize(turns, { ordinary: 'Ordinary' });
  expect(summary?.median).toMatchObject({
    modelRequests: 1,
    uncachedInputTokens: 1900,
    firstVisibleMs: 200,
    finalMs: 2000,
  });
  expect(summary?.requests[0]).toMatchObject({
    stage: 'answer',
    instructionsTokens: 600,
    promptTokens: 200,
    schemaTokens: 150,
    firstTokenMs: 50,
  });
  const table = formatAppleTurnReport(
    summarize(turns, { ordinary: 'Ordinary' }),
    {
      host: { Machine: 'synthetic' },
      load: { min: 2, median: 2, max: 2 },
      busiest: [],
      rounds: 3,
    },
  );
  expect(table).toContain('| ordinary | 1 | 1 | 1900 |');
  expect(table).toContain('| 3/3 | answer 3/3 |');
  expect(table).toContain('| 1 | answer | stream | 600 | 200 | 0 | 150 |');
});
