import {
  providerSuccess,
  type LanguageModelProvider,
  type LanguageModelStreamEvent,
} from '@orot/model-runtime';
import { callModelWithEvidenceFreshness } from '../src/multiAgent/modelCallFreshness';
import type { RuntimeContext } from '../src/multiAgent/runtimeContext';
import { createEuropePmcEvidenceSearchTool } from '../src';
import { makeProvider, workflowOptions } from './multiAgent-external-evidence-fixtures';

const response = { text: '{"done":true}', toolCalls: [], finishReason: 'complete' as const };
const request = {
  messages: [{ role: 'user' as const, content: 'Synthetic report.' }],
  responseFormat: { type: 'json_schema' as const, name: 'report', schema: { type: 'object' } },
};
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** One scripted reply. Only the declared limits differ between the routes. */
function run(
  reply: () => AsyncGenerator<LanguageModelStreamEvent>,
  capabilities: Partial<LanguageModelProvider['capabilities']>,
  report = true,
) {
  const base = makeProvider([]).provider;
  const signals: AbortSignal[] = [];
  const provider: LanguageModelProvider = {
    ...base,
    capabilities: {
      ...base.capabilities,
      streaming: true,
      structuredOutput: true,
      lookupAnswerWatchdog: { firstProgressMs: 120_000, progressGapMs: 30_000 },
      ...capabilities,
    },
    generate: jest.fn(async () => providerSuccess(response)),
    async *stream(_request, options) {
      if (options?.callSignal) signals.push(options.callSignal);
      for await (const event of reply()) yield providerSuccess(event);
    },
  };
  const tool = createEuropePmcEvidenceSearchTool({
    service: { search: async () => ({ status: 'available', publications: [] }) },
    consent: { authorize: async () => 'authorized' },
  });
  const options = workflowOptions(provider, tool);
  const controller = new AbortController();
  const context = {
    options: {
      ...options,
      ...(report
        ? { task: { ...options.task, nativeEvidenceProgress: 'until_unchanged' as const } }
        : {}),
    },
    signal: controller.signal,
    timedOut: () => false,
    currentEvidence: { ...options.initialEvidence, items: [] },
  } as unknown as RuntimeContext<unknown>;
  const startedAt = Date.now();
  let ended = 0;
  const outcome = callModelWithEvidenceFreshness(context, request).then((value) => {
    ended = Date.now() - startedAt;
    return value;
  });
  return { outcome, provider, signals, elapsed: () => ended, controller };
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

const routes = [
  ['an on-device model', { processing: 'on-device', structuredOutputStreaming: true }],
  ['a remote model', { processing: 'remote', structuredOutputStreaming: false }],
  ['a model without display rules', {}],
] as const;

test.each(routes)('a report from %s that only repeats itself ends', async (_name, capabilities) => {
  const f = run(async function* () {
    yield { type: 'text_delta', text: '{"text":"' };
    while (true) {
      await wait(500);
      yield { type: 'text_delta', text: '오늘 심박수는 평소와 비슷합니다. ' };
    }
  }, capabilities);
  await jest.advanceTimersByTimeAsync(120_000);
  await expect(f.outcome).resolves.toMatchObject({
    status: 'unavailable',
    errorCode: 'response_stalled',
  });
  expect(f.elapsed()).toBeLessThan(60_000);
  expect(f.signals.map((signal) => signal.aborted)).toEqual([true]);
  expect(f.controller.signal.aborted).toBe(false);
});

test.each(routes)('a finished text from %s that never completes ends', async (_n, capabilities) => {
  const f = run(async function* () {
    yield { type: 'text_snapshot', text: '{"text":"완료"}' };
    while (true) {
      await wait(1_000);
      yield { type: 'text_snapshot', text: '{"text":"완료"}' };
    }
  }, capabilities);
  await jest.advanceTimersByTimeAsync(31_000);
  await expect(f.outcome).resolves.toMatchObject({ errorCode: 'response_stalled' });
});

test.each(routes)('a long report from %s has no time or length limit', async (_n, capabilities) => {
  const f = run(async function* () {
    // More than an hour and more characters than any removed limit allowed.
    for (let index = 0; index < 600; index += 1) {
      await wait(7_000);
      yield {
        type: 'text_delta',
        text: `| ${index} | 걸음 | 없음 | 비슷한 문장입니다. |\n`.repeat(3),
      };
    }
    yield { type: 'completed', response };
  }, capabilities);
  await jest.advanceTimersByTimeAsync(4_300_000);
  await expect(f.outcome).resolves.toMatchObject({ status: 'response', response });
  expect(f.elapsed()).toBe(4_200_000);
  expect(f.signals.map((signal) => signal.aborted)).toEqual([false]);
});

test('a task that is not a report keeps its ordinary path', async () => {
  const f = run(
    async function* () {
      yield { type: 'completed', response };
    },
    { processing: 'on-device', structuredOutputStreaming: true },
    false,
  );
  await expect(f.outcome).resolves.toMatchObject({ status: 'response' });
  expect(f.provider.generate).toHaveBeenCalledTimes(1);
  expect(f.signals).toEqual([]);
});
