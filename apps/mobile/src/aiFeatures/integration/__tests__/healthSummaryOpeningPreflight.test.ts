import { createHealthSummaryDiagnostic } from '../healthSummaryDiagnostic';
import { NativeModules } from 'react-native';
import { providerSuccess } from '@orot/model-runtime';
import type { runDiseaseHypothesisAnalysis } from '../../../diseaseHypotheses/task';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { apple, localData } from '../featureServiceFixtures';
import { createHealthSummaryService } from '../healthSummaryService';

function gate() {
  let open!: () => void;
  const done = new Promise<void>(resolve => {
    open = resolve;
  });
  return { done, open };
}

const opening = '요청하신 기간의 흐름을 살펴볼게요.';

function runFixture(
  outcome: 'completed' | 'failed' | 'unavailable' | 'cancelled' | 'remote',
  current = () => true,
) {
  const abort = new AbortController();
  const began = gate();
  const held = gate();
  const generate = jest
    .fn()
    .mockResolvedValueOnce(
      providerSuccess({
        text: opening,
        toolCalls: [],
        finishReason: 'complete',
      }),
    )
    .mockResolvedValueOnce(
      providerSuccess({
        text: 'ALLOW',
        toolCalls: [],
        finishReason: 'complete',
      }),
    );
  const provider = {
    ...apple.provider,
    capabilities: { ...apple.provider.capabilities, streaming: false },
    generate,
  };
  const runner = jest.fn(async () => ({ status: 'failure' }) as never);
  const onTaskStreamEvent = jest.fn();
  const authorize = jest.fn(async () => 'authorized' as const);
  const service = createHealthSummaryService({
    selectedAi: async () => ({
      status: 'ready',
      selection: { providerId: provider.id, modelId: apple.modelId },
      option: { ...apple, provider },
      provider,
      modelId: apple.modelId,
      recipient: outcome === 'remote' ? 'synthetic-remote' : 'on-device',
      remoteProcessing: outcome === 'remote',
    }),
    loadData: async () => {
      began.open();
      await held.done;
      if (outcome === 'failed')
        throw new Error('PRIVATE SYNTHETIC LOAD DETAIL');
      const { data } = localData([]);
      return outcome === 'unavailable'
        ? { ...data, readHealthContext: undefined }
        : { ...data, readHealthContext: jest.fn() };
    },
    registry: new LocalEvidenceReferenceRegistry(),
    consent: { authorize },
    runner: runner as unknown as typeof runDiseaseHypothesisAnalysis,
    createRunId: () => 'summary-preflight',
  });
  const observer = {
    inputOrigin: 'shortcut' as const,
    explicitHealthSummaryDiagnosticShortcut: current,
    onTaskStreamEvent,
  };
  const result = service(
    { question: '최근 건강 기록을 요약해줘' },
    abort.signal,
    observer,
    createHealthSummaryDiagnostic(observer),
  );
  return {
    abort,
    began,
    held,
    result,
    generate,
    runner,
    authorize,
    onTaskStreamEvent,
  };
}

test.each([
  'completed',
  'failed',
  'unavailable',
  'cancelled',
  'remote',
] as const)(
  'records the local opening preflight as %s without changing the request',
  async outcome => {
    const original = NativeModules.OrotProviderDiagnostics;
    const report = jest.fn();
    NativeModules.OrotProviderDiagnostics = { enabled: true, report };
    const state = runFixture(outcome);
    try {
      await state.began.done;
      const marker = () =>
        report.mock.calls
          .filter(([, stage]) => stage === 'opening_preflight')
          .map(([feature, , token]) => [feature, token]);
      expect(marker()).toEqual(
        outcome === 'remote' ? [] : [['health_summary', 'started']],
      );
      expect(state.generate).not.toHaveBeenCalled();
      expect(state.authorize).not.toHaveBeenCalled();
      expect(state.onTaskStreamEvent).not.toHaveBeenCalled();
      expect(state.runner).not.toHaveBeenCalled();

      if (outcome === 'cancelled') state.abort.abort();
      state.held.open();
      await state.result;
      expect(marker()).toEqual(
        outcome === 'remote'
          ? []
          : [
              ['health_summary', 'started'],
              ['health_summary', outcome],
            ],
      );
      const completed = outcome === 'completed' || outcome === 'remote';
      expect(state.generate).toHaveBeenCalledTimes(completed ? 2 : 0);
      expect(state.onTaskStreamEvent).toHaveBeenCalledTimes(completed ? 1 : 0);
      expect(state.runner).toHaveBeenCalledTimes(completed ? 1 : 0);
      if (completed) {
        expect(state.runner).toHaveBeenCalledWith(
          expect.any(Object),
          undefined,
          expect.any(Object),
          expect.any(Function),
          expect.any(Object),
          outcome === 'remote' ? 'disease' : expect.any(Function),
        );
      }
      if (outcome === 'completed') {
        const finished = report.mock.calls.findIndex(
          ([, stage, token]) =>
            stage === 'opening_preflight' && token === 'completed',
        );
        const generated = report.mock.calls.findIndex(
          ([, stage]) => stage === 'opening_generate',
        );
        expect(finished).toBeLessThan(generated);
        expect(report.mock.calls[generated]).toEqual([
          'health_summary',
          'opening_generate',
          'started',
        ]);
        expect(state.authorize).not.toHaveBeenCalled();
      }
      expect(JSON.stringify(report.mock.calls)).not.toContain(
        'PRIVATE SYNTHETIC LOAD DETAIL',
      );
    } finally {
      state.held.open();
      await state.result;
      NativeModules.OrotProviderDiagnostics = original;
    }
  },
);

test('Stop completes Apple summary without waiting for a held or rejecting local adapter', async () => {
  const state = runFixture('failed');
  try {
    await state.began.done;
    let returned: Awaited<typeof state.result> | undefined;
    const observed = state.result.then(value => {
      returned = value;
    });
    state.abort.abort();
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
    expect(returned).toEqual({
      failure: { status: 'failure', kind: 'cancelled' },
    });
    expect(state.generate).not.toHaveBeenCalled();
    expect(state.runner).not.toHaveBeenCalled();
    await observed;
  } finally {
    state.held.open();
    await state.result;
  }
});

test('retired shortcut cannot tag held preflight, opening or final workflow after release', async () => {
  const original = NativeModules.OrotProviderDiagnostics;
  const report = jest.fn();
  NativeModules.OrotProviderDiagnostics = { enabled: true, report };
  let current = true;
  const state = runFixture('completed', () => current);
  try {
    await state.began.done;
    expect(report.mock.calls).toEqual([
      ['health_summary', 'opening_preflight', 'started'],
    ]);
    current = false;
    state.held.open();
    await state.result;
    expect(
      report.mock.calls.filter(([feature]) => feature === 'health_summary'),
    ).toHaveLength(1);
    expect(report.mock.calls).toContainEqual([
      'disease',
      'opening_preflight',
      'completed',
    ]);
    expect(report.mock.calls).toContainEqual([
      'disease',
      'opening_generate',
      'started',
    ]);
    const feature = (state.runner.mock.calls as unknown[][])[0][5];
    expect(typeof feature === 'function' && feature()).toBe('disease');
    expect(state.generate).toHaveBeenCalledTimes(2);
  } finally {
    state.held.open();
    await state.result;
    NativeModules.OrotProviderDiagnostics = original;
  }
});
