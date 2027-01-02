import { InMemoryFakeLanguageModelProvider } from '@orot/model-runtime';
import type { AiFeatureServiceDependencies } from '../src/aiFeatures/integration/featureServices';
import {
  historyFixtureModel as model,
  type HistoryHydrationTarget,
} from './overviewHistoryHydrationSeed';

const provider = new InMemoryFakeLanguageModelProvider({
  id: model.providerId,
  error: {
    code: 'invalid_request',
    message: 'No inference in History fixture.',
    retryable: false,
  },
});

/** Hold the exact long fixture's real display lookup before it opens the
 * protected reader. Everything else, including strict source lookup, stays
 * with the canonical service. Back cancels the actual UI reader's signal. */
export function overviewHistoryHydrationDependencies(
  target: HistoryHydrationTarget,
  wait: (signal: AbortSignal) => Promise<void>,
): AiFeatureServiceDependencies {
  return {
    selectedAi: {
      selectionStore: {
        load: async () => model,
        save: async () => {
          throw new Error('The History fixture never changes selection.');
        },
        clear: async () => {
          throw new Error('The History fixture never changes selection.');
        },
      },
      loadAppleOption: async () => ({
        provider,
        modelId: model.modelId,
        displayName: 'Synthetic History',
        privacyBoundary: 'on-device',
        availability: { status: 'available' },
      }),
    },
    // Retain the existing isolated fixture's local-data dependency.
    loadLocalData: async () =>
      (
        await import('../src/aiFeatures/integration/localData')
      ).openAiFeatureLocalData(),
    conversationFixture: services => {
      if (!target) return services;
      const report = services.dailyReport;
      if (!report)
        throw new Error('History needs the actual saved report reader');
      return {
        ...services,
        dailyReport: {
          ...report,
          async lookup(identity, signal, mode) {
            if (
              mode !== 'overview-presentation' ||
              identity.key !== target.identity.key ||
              identity.localDate !== target.identity.localDate ||
              identity.timeZone !== target.identity.timeZone
            )
              return report.lookup(identity, signal, mode);
            if (!signal)
              throw new Error('Protected fixture read requires a signal');
            if (!signal.aborted) await wait(signal);
            // The stock storage lookup returns error before reading on abort.
            if (signal.aborted) return { status: 'error' };
            const saved = await report.lookup(identity, signal, mode);
            if (
              !signal.aborted &&
              (saved.status !== 'saved' ||
                saved.runId !== target.runId ||
                saved.revision !== target.revision)
            )
              throw new Error('The seeded History report changed');
            return saved;
          },
        },
      };
    },
  };
}
