import { AppleFoundationModelsProvider } from '@orot/provider-apple';
import { streamFromComplete } from '../../../aiFeatures/integration/testSupport/streamFromComplete';
import { FakeNativeBridge } from '../../../../../../packages/provider-apple/__tests__/providerTestSupport';
import * as diagnostics from '../../../providers/diagnostics';
import { visitNativeToolDenialObserver } from '../visitNativeToolDenialObserver';
import { runVisitQuestionWorkflow } from '../workflow';
import { modelResponseFixture } from '../testSupport/modelResponseFixture';
import {
  makeProvider,
  preparedContext,
  selectedOption,
  successfulOutputs,
} from '../testSupport/workflowFixtures';

function setup() {
  const prepared = preparedContext();
  const native = new FakeNativeBridge();
  streamFromComplete(native);
  const provider = new AppleFoundationModelsProvider(native);
  const selected = selectedOption(provider, 'on-device');
  const run = (signal = new AbortController().signal) =>
    runVisitQuestionWorkflow({
      prepared,
      selection: selected.selection,
      providerOptions: [selected.option],
      signal,
    });
  return { prepared, native, run };
}

test('runs the visit workflow through the Apple adapter with synthetic guided responses', async () => {
  const { prepared, native, run } = setup();
  const outputs = successfulOutputs(
    prepared.initialEvidence,
    prepared.supplementalEvidence,
  );
  const requests: unknown[] = [];
  native.generate = jest.fn(async request => {
    requests.push(request);
    return modelResponseFixture(outputs[requests.length - 1] ?? '');
  });
  const result = await run();
  expect(result.status).toBe('ready');
  if (result.status !== 'ready')
    throw new Error('Synthetic questions were not generated.');
  expect(result.questions).toHaveLength(3);
  expect(requests).toHaveLength(2);
  expect(requests[0]).toMatchObject({
    responseFormat: { schema: expect.any(Object) },
  });
});

test('rejects unparseable guided output without producing questions', async () => {
  const { native, run } = setup();
  native.generate = jest.fn(async () => modelResponseFixture('{invalid'));
  const result = await run();
  expect(result.status).toBe('rejected_output');
  expect(result).not.toHaveProperty('questions');
  expect(native.generate).toHaveBeenCalledTimes(1);
});

test('reports a native refusal without retrying or returning questions', async () => {
  const { native, run } = setup();
  native.generate = jest.fn(async () => {
    throw Object.assign(new Error('Synthetic private provider detail'), {
      code: 'SAFETY_REFUSAL',
    });
  });
  const result = await run();
  expect(result).toMatchObject({
    status: 'unavailable',
    message:
      '선택한 AI 서비스가 이 요청에 답하지 않았어요. 질문을 바꿔 다시 시도해 주세요.',
  });
  expect(JSON.stringify(result)).not.toContain(
    'Synthetic private provider detail',
  );
  expect(result).not.toHaveProperty('questions');
  expect(native.generate).toHaveBeenCalledTimes(1);
});

test('does not invoke native generation while the model is not ready', async () => {
  const { native, run } = setup();
  native.availability = 'modelNotReady';
  const result = await run();
  expect(result.status).toBe('unavailable');
  expect(native.generateCount).toBe(0);
});

test('cancels the matching native request and ignores a late response', async () => {
  const { prepared, native, run } = setup();
  let started!: () => void;
  const dispatched = new Promise<void>(resolve => {
    started = resolve;
  });
  let finish!: (value: ReturnType<typeof modelResponseFixture>) => void;
  native.generateWait = new Promise(resolve => {
    finish = resolve;
  });
  native.onGenerate = started;
  const controller = new AbortController();
  const pending = run(controller.signal);
  await dispatched;
  controller.abort();
  finish(
    modelResponseFixture(
      successfulOutputs(
        prepared.initialEvidence,
        prepared.supplementalEvidence,
      )[0]!,
    ),
  );
  expect((await pending).status).toBe('cancelled');
  expect(native.cancelled).toEqual(native.generatedRequestIds);
  expect(native.generateCount).toBe(1);
  expect(prepared.searchEvidence).not.toHaveBeenCalled();
});

test.each([
  [
    'not_available',
    1,
    'synthetic-unregistered-private-tool',
    { query: 'synthetic-private-query' },
  ],
  [
    'arguments_rejected',
    // One correction request, which this model answers with the same call.
    2,
    'local-personal-records',
    { disallowed: 'synthetic-private-query' },
  ],
] as const)(
  'Apple Visit reports only the closed pre-tool denial token %s without starting a search',
  async (outcome, calls, name, args) => {
    const { native, prepared, run } = setup();
    const report = jest.fn();
    const bridge = { enabled: true, report };
    const diagnostic = jest
      .spyOn(diagnostics, 'readProviderDiagnosticsBridge')
      .mockReturnValue(bridge);
    try {
      native.generate = jest.fn(async () => ({
        text: 'synthetic-private-answer',
        toolCalls: [{ id: 'synthetic-private-call', name, arguments: args }],
        finishReason: 'tool_calls' as const,
      }));
      const result = await run();
      expect(result.status).toBe('rejected_output');
      expect(prepared.searchEvidence).not.toHaveBeenCalled();
      expect(native.generate).toHaveBeenCalledTimes(calls);
      expect(report.mock.calls.slice(0, 1)).toEqual([
        ['visit', 'validation', 'visit_native_tool_' + outcome],
      ]);
    } finally {
      diagnostic.mockRestore();
    }
  },
);

test('Visit native denial observation rejects disabled or impossible packets before the bridge', () => {
  const report = jest.fn();
  const bridge = { enabled: false, report };
  const diagnostic = jest
    .spyOn(diagnostics, 'readProviderDiagnosticsBridge')
    .mockReturnValue(bridge);
  try {
    expect(visitNativeToolDenialObserver()).toBeUndefined();
    bridge.enabled = true;
    const observe = visitNativeToolDenialObserver()!;
    observe('synthetic-private-payload' as Parameters<typeof observe>[0]);
    observe('arguments_rejected');
    expect(report.mock.calls).toEqual([
      ['visit', 'validation', 'visit_native_tool_arguments_rejected'],
    ]);
  } finally {
    diagnostic.mockRestore();
  }
});

test('reports the same closed denial token for a Visit model that is not Apple', async () => {
  const report = jest.fn();
  const bridge = { enabled: true, report };
  const diagnostic = jest
    .spyOn(diagnostics, 'readProviderDiagnosticsBridge')
    .mockReturnValue(bridge);
  try {
    const { provider, requests } = makeProvider([
      JSON.stringify({
        text: 'synthetic-private-answer',
        toolCalls: [
          {
            id: 'synthetic-private-call',
            name: 'synthetic-unregistered-private-tool',
            arguments: { query: 'synthetic-private-query' },
          },
        ],
        finishReason: 'tool_calls',
      }),
    ]);
    const prepared = preparedContext();
    const { selection, option } = selectedOption(
      { ...provider, displayName: 'Apple Intelligence' },
      'on-device',
    );
    const result = await runVisitQuestionWorkflow({
      prepared,
      selection,
      providerOptions: [option],
    });
    expect(result.status).toBe('rejected_output');
    expect(requests).toHaveLength(1);
    expect(prepared.searchEvidence).not.toHaveBeenCalled();
    // A fixed token only: no tool name, arguments or answer text.
    expect(report.mock.calls).toEqual([
      ['visit', 'validation', 'visit_native_tool_not_available'],
    ]);
  } finally {
    diagnostic.mockRestore();
  }
});
