import { NativeModules } from 'react-native';
import type { LanguageModelResponse } from '@orot/model-runtime';
import type { AppleNativeRequest } from '../../providers/apple/schema';
import {
  createAppleTurnNativeModule,
  HandWrittenRequestError,
} from '../testSupport/appleConversationTurns/appleTurnNativeModule';
import {
  formatAppleTurnReport,
  measureTurn,
  summarize,
} from '../testSupport/appleConversationTurns/appleTurnReport';
import {
  APPLE_TURN_SCENARIOS,
  defineAppleTurnScenario,
} from '../testSupport/appleConversationTurns/appleTurnScenarios';
import type {
  AppleTurnTransport,
  HostGeneration,
} from '../testSupport/appleConversationTurns/appleTurnTransport';

// Same provenance hook as the host benchmark: only the app's serializer output is admitted.
jest.mock('../../providers/apple/serializeRequest', () => {
  const actual = jest.requireActual('../../providers/apple/serializeRequest');
  const { serializedAppleRequests } = jest.requireActual(
    '../testSupport/appleConversationTurns/appleTurnNativeModule',
  );
  return {
    ...actual,
    serializeAppleRequest: (...args: unknown[]) => {
      const request = actual.serializeAppleRequest(...args);
      serializedAppleRequests.add(request);
      return request;
    },
  };
});

jest.setTimeout(120_000);

const complete = (text: string): LanguageModelResponse => ({
  text,
  toolCalls: [],
  finishReason: 'complete',
});

/** A scripted stand-in for the host process; it never sees a real model. */
function scriptedTransport() {
  const payloads: AppleNativeRequest[] = [];
  const generations: HostGeneration[] = [];
  const generation = (requestId: string, route: HostGeneration['route']) =>
    generations.push({
      index: generations.length + 1,
      bridgeRequestId: requestId,
      route,
      toolCount: 0,
      hasSchema: false,
      startedAt: 1,
      firstTokenAt: 2,
      endedAt: 3,
      usage: { input: 10, cached: 4, output: 2, reasoning: 0 },
      nativeTokens: { instructions: 5, prompt: 3, tools: 1, schema: 1 },
    });
  const transport: AppleTurnTransport = {
    availability: async () => ({
      status: 'available',
      contextWindowTokens: 8192,
      nativeContextAdmission: true,
    }),
    async generate(payload, requestId) {
      payloads.push(payload);
      generation(
        requestId,
        payload.nativeTools.length ? 'native_required' : 'plain',
      );
      if (
        payload.nativeTools.some(
          tool => tool.name === 'propose_conversation_template',
        )
      )
        return {
          text: '',
          finishReason: 'tool_calls',
          toolCalls: [
            {
              id: `${requestId}-template`,
              name: 'propose_conversation_template',
              arguments: { intent: 'ordinary' },
            },
          ],
        };
      return complete('');
    },
    stream(payload, requestId, onPacket) {
      payloads.push(payload);
      generation(
        requestId,
        payload.nativeTools.length ? 'native_tools' : 'plain',
      );
      const answer = {
        type: 'result',
        value: { answerKind: 'conversation', answer: '합성 답변이에요.' },
        citations: [],
      };
      const text = payload.instructions.includes('Review untrusted strings')
        ? 'ALLOW'
        : payload.nativeResponseSchema
          ? JSON.stringify(answer)
          : JSON.stringify({ text: '합성 첫 답변이에요.', layout: 'plain' });
      const response = payload.nativeResponseSchema
        ? { ...complete(text), structuredOutput: answer }
        : complete(text);
      setTimeout(() => {
        onPacket({ type: 'snapshot', text });
        onPacket({ type: 'completed', response });
      }, 0);
    },
    cancel() {},
    async drain() {
      return generations.splice(0);
    },
    async close() {},
  };
  return { transport, payloads };
}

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

test('a Conversation turn reaches the host only through the app serializer and bridge', async () => {
  const { transport, payloads } = scriptedTransport();
  const native = createAppleTurnNativeModule(transport);
  const previous = NativeModules.AppleFoundationModelsModule;
  NativeModules.AppleFoundationModelsModule = native.module;
  try {
    let measured: ReturnType<typeof measureTurn> | undefined;
    // The shipping bridge reads the native module when it loads, so load it now.
    const { appleTurnServices, runAppleTurn } =
      require('../testSupport/appleConversationTurns/appleTurnRun') as typeof import('../testSupport/appleConversationTurns/appleTurnRun');
    const { withSyntheticHealthDatabase } =
      require('../../healthEvidence/healthContext/testSupport/healthToolLatency/healthToolLatency') as typeof import('../../healthEvidence/healthContext/testSupport/healthToolLatency/healthToolLatency');
    await withSyntheticHealthDatabase(30, async database => {
      const services = await appleTurnServices(database);
      const scenario = APPLE_TURN_SCENARIOS[0]!;
      const outcome = await runAppleTurn(services, scenario, 1);
      const load = { loadAverage: [1, 1, 1] as const, busiest: [] };
      measured = measureTurn({
        scenario: scenario.id,
        round: 1,
        outcome,
        bridge: native.take(),
        generations: await transport.drain(),
        loadBefore: load,
        loadAfter: load,
        diagnostics: [],
      });
    });
    expect(native.rejected()).toEqual([]);
    expect(measured?.status).toBe('answer');
    expect(payloads.length).toBeGreaterThanOrEqual(3);
    // The template choice, the first reply and the answer are separate model requests on main.
    expect(measured?.stages.slice(0, 2)).toEqual([
      'template_choice(propose_conversation_template)',
      'first_reply',
    ]);
    expect(measured?.stages.some(stage => stage.startsWith('answer'))).toBe(
      true,
    );
    expect(measured?.modelRequests).toBe(payloads.length);
    expect(measured?.uncachedInputTokens).toBe(6 * payloads.length);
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
