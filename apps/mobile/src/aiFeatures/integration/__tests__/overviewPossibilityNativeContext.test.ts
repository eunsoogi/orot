import { mockNativeModulePerTest } from '../../../../test-support/installNativeModule';
import { t } from '../../../i18n';
import { createAppleSelectionOption } from '../../../providers/selection/options';
import { getRagConversationFailureCopy } from '../../../ragConversation/copy';
import type { RagConversationObserver } from '../../../ragConversation/service';
import type { ConversationEntryContext } from '../conversationIntent';
import { conversationIntentRequests } from '../conversationIntent';
import { ownOverviewPossibilityShortcut } from '../overviewConsultedPossibilityOwner';
import { refreshOwnedOverviewNativeContext } from '../overviewPossibilityNativeContext';
import type { requireSelectedAi } from '../provider';
import { ragConversationFailure } from '../ragConversationFailure';

const lease = { id: 'local-session', version: 1 };
const question = conversationIntentRequests.possibilities;
const entry = {
  intent: 'possibilities',
  entryKey: 'conversation-choice:1',
  directOverviewPossibilityRequest: true,
} as const satisfies ConversationEntryContext;
type Selection = ReturnType<typeof requireSelectedAi>;
function selection(window: number, current: () => boolean): Selection {
  const option = createAppleSelectionOption('available', window, true);
  const { provider, modelId } = option;
  return {
    status: 'ready',
    option,
    provider,
    modelId,
    selection: { providerId: provider.id, modelId },
    recipient: 'on-device',
    remoteProcessing: false,
    onDeviceSelectionWitness: { isCurrent: current, subscribe: () => () => {} },
  };
}

function fixture() {
  const controller = new AbortController();
  const current = () => !controller.signal.aborted;
  const cold = selection(0, current);
  const ready = selection(8192, current);
  const observer = {
    inputOrigin: 'shortcut',
    retentionRequestId: 'local-request',
    retentionSession: lease,
  } as RagConversationObserver;
  function run(
    resolve: () => Promise<Selection>,
    options?: { context?: ConversationEntryContext; copy?: true },
  ) {
    const assertSelection = jest.fn(async (selected: Selection) => ({
      status: 'answer' as const,
      answer: String(selected.option.contextWindowTokens),
      citations: [],
    }));
    const send = ownOverviewPossibilityShortcut(
      async (_, __, signal, observed, received) =>
        assertSelection(
          await refreshOwnedOverviewNativeContext(
            cold,
            {
              entry: options?.copy && received ? { ...received } : received,
              signal,
            },
            observed,
            resolve,
          ),
        ),
      1,
      lease,
      current,
    );
    return {
      result: send(
        question,
        [],
        controller.signal,
        observer,
        options?.context ?? entry,
      ),
      assertSelection,
    };
  }
  return { controller, cold, ready, run, current };
}

test('only a genuine app-owned tap refreshes a zero window into the measured local option', async () => {
  const f = fixture();
  expect(f.cold.option.nativeContextProbePending).toBe(true);
  expect(f.cold.option.contextWindowTokens).toBeUndefined();
  expect(f.cold.option.nativeContextAdmission).toBeUndefined();
  const refresh = jest
    .fn()
    .mockResolvedValueOnce(f.cold)
    .mockResolvedValueOnce(f.ready);
  const live = f.run(refresh);
  await expect(live.result).resolves.toMatchObject({ answer: '8192' });
  expect(refresh).toHaveBeenCalledTimes(2);
  expect(live.assertSelection).toHaveBeenCalledWith(f.ready);
  expect(f.ready.option.nativeContextProbePending).toBeUndefined();
});

test.each(['unmarked', 'copied'] as const)(
  '%s entry cannot refresh the provider or run without a size',
  async mode => {
    const f = fixture();
    const refresh = jest.fn().mockResolvedValue(f.ready);
    const run = f.run(
      refresh,
      mode === 'unmarked'
        ? {
            context: { ...entry, directOverviewPossibilityRequest: undefined },
          }
        : { copy: true },
    );
    await expect(run.result).rejects.toMatchObject({
      status: 'apple-model-not-ready',
    });
    expect(refresh).not.toHaveBeenCalled();
    expect(run.assertSelection).not.toHaveBeenCalled();
  },
);

test('a zero still returned after bounded rechecks dispatches no model and reports unavailability', async () => {
  const f = fixture();
  const refresh = jest.fn().mockResolvedValue(f.cold);
  const live = f.run(refresh);
  const result = await live.result.catch(error =>
    ragConversationFailure(error, f.controller.signal, 'selection'),
  );
  expect(result).toEqual({ status: 'failure', kind: 'apple_model_not_ready' });
  expect(getRagConversationFailureCopy('apple_model_not_ready')).toBe(
    t('provider.apple.modelNotReady'),
  );
  expect(refresh).toHaveBeenCalledTimes(2);
  expect(live.assertSelection).not.toHaveBeenCalled();
});

test('neither cancellation nor a changed selection can send the refreshed model', async () => {
  const f = fixture();
  const cancelled = f.run(async () => {
    f.controller.abort();
    return f.ready;
  });
  await expect(cancelled.result).rejects.toMatchObject({ name: 'AbortError' });
  expect(cancelled.assertSelection).not.toHaveBeenCalled();
  const g = fixture();
  const changed = g.run(async () => ({ ...g.ready, recipient: 'elsewhere' }));
  await expect(changed.result).rejects.toMatchObject({ name: 'AbortError' });
  expect(changed.assertSelection).not.toHaveBeenCalled();
});

test('the last same-owner read is scheduled late, within the absolute deadline', async () => {
  jest.useFakeTimers();
  try {
    const f = fixture();
    const refresh = jest
      .fn()
      .mockResolvedValueOnce(f.cold)
      .mockResolvedValueOnce(f.ready);
    const live = f.run(refresh);
    await jest.advanceTimersByTimeAsync(879);
    expect(refresh).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    await expect(live.result).resolves.toMatchObject({ answer: '8192' });
    expect(refresh).toHaveBeenCalledTimes(2);
  } finally {
    jest.useRealTimers();
  }
});

test('a stalled native metadata read expires, and its late success cannot dispatch', async () => {
  jest.useFakeTimers();
  try {
    const f = fixture();
    let finish: (value: Selection) => void = () => {};
    const refresh = jest.fn(
      () =>
        new Promise<Selection>(resolve => {
          finish = resolve;
        }),
    );
    const live = f.run(refresh);
    const result = live.result.catch(error => error);
    await jest.advanceTimersByTimeAsync(999);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(live.assertSelection).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    await expect(result).resolves.toMatchObject({
      status: 'apple-model-not-ready',
    });
    finish(f.ready);
    await jest.advanceTimersByTimeAsync(100);
    expect(live.assertSelection).not.toHaveBeenCalled();
  } finally {
    jest.useRealTimers();
  }
});

const installDiagnostics = mockNativeModulePerTest('OrotProviderDiagnostics');
const readinessStage = 'overview_apple_context_readiness';

test.each(['disabled', 'enabled', 'throws'] as const)(
  'reports only the exact opted-in cold transition, regardless of diagnostics: %s',
  async mode => {
    const report = jest.fn(() => {
      if (mode === 'throws') throw new Error('diagnostic bridge unavailable');
    });
    installDiagnostics({ enabled: mode !== 'disabled', report });
    const f = fixture();
    const run = f.run(async () => f.ready);
    await expect(run.result).resolves.toMatchObject({ answer: '8192' });
    expect(report.mock.calls).toEqual(
      mode === 'disabled'
        ? []
        : [
            ['rag', readinessStage, 'started'],
            ['rag', readinessStage, 'completed'],
          ],
    );
  },
);

test('a retired route cannot report readiness and a copied receipt cannot report either marker', async () => {
  const report = jest.fn();
  installDiagnostics({ enabled: true, report });
  const f = fixture();
  await expect(
    f.run(async () => f.ready, { copy: true }).result,
  ).rejects.toMatchObject({ status: 'apple-model-not-ready' });
  expect(report).not.toHaveBeenCalled();
  await expect(
    f.run(async () => ({ ...f.ready, recipient: 'elsewhere' })).result,
  ).rejects.toMatchObject({ name: 'AbortError' });
  expect(report.mock.calls).toEqual([['rag', readinessStage, 'started']]);
});
