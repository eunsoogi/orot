import { onDeviceContextWindow } from '../../../providers/testSupport/selectedTextProvider';
import { syntheticHealthPatternTools } from './healthPatternToolsFixture';
import {
  InMemoryFakeLanguageModelProvider,
  providerSuccess,
} from '@orot/model-runtime';
import type { ConsentDecision, EvidenceReference } from '@orot/agent-runtime';
import {
  healthPatternPlanFor,
  HEALTH_PATTERN_METRICS,
  type HealthPatternMetric,
} from '../../../healthEvidence/healthContext/healthPatternCatalog';
import {
  HEALTH_PATTERN_PROJECTION,
  type HealthPatternSeries,
} from '../../../healthEvidence/healthContext/healthPatternPairing';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import type { HealthPatternToolSource } from '../healthPatternSharedTools';
import { createSelectedHealthPatternService } from '../selectedHealthPatternService';

const januaryWindow = {
  fromInclusive: '2035-01-01T00:00:00Z',
  toExclusive: '2035-01-29T00:00:00Z',
  timeZone: 'UTC',
};
const plan = healthPatternPlanFor(
  'steps',
  'body-mass',
  'same_civil_day',
  'lower_vs_upper_observed',
)!;
const reporter = (value: unknown) =>
  providerSuccess({
    text: JSON.stringify(value),
    finishReason: 'complete' as const,
    toolCalls: [],
  });

export function selectedPatternServiceFixture(
  remoteProcessing = false,
  options: {
    toolCalling?: boolean;
    tools?: HealthPatternToolSource;
    window?: typeof januaryWindow;
    contextWindowTokens?: number;
  } = {},
) {
  const window = options.window ?? januaryWindow;
  const question = { plan, question: 'Synthetic pattern question' };
  const untouched = { plan, question: 'Synthetic pattern question' };
  const provider = new InMemoryFakeLanguageModelProvider({
    capabilities: {
      streaming: false,
      ...(options.toolCalling ? { toolCalling: true } : {}),
    },
  });
  const generate = jest.spyOn(provider, 'generate').mockResolvedValue(
    reporter({
      type: 'result',
      value: { presentation: 'difference-first' },
    }),
  );
  let revision = 0;
  const listeners = new Set<() => void>();
  const selectedAi = jest.fn(async () => {
    const selectedRevision = revision;
    return {
      status: 'ready' as const,
      modelId: 'synthetic',
      provider,
      recipient: 'device',
      remoteProcessing,
      selection: { providerId: provider.id, modelId: 'synthetic' },
      ...(remoteProcessing
        ? {}
        : {
            onDeviceSelectionWitness: {
              isCurrent: () => revision === selectedRevision,
              subscribe(listener: () => void) {
                listeners.add(listener);
                return () => {
                  listeners.delete(listener);
                };
              },
            },
          }),
      option: {
        provider,
        modelId: 'synthetic',
        displayName: 'Synthetic',
        privacyBoundary: remoteProcessing
          ? ('selected-context-remote' as const)
          : ('on-device' as const),
        availability: { status: 'available' as const },
        // The on-device SDK counts its own requests, as in the app.
        ...(remoteProcessing
          ? {}
          : {
              ...onDeviceContextWindow,
              ...(options.contextWindowTokens !== undefined
                ? { contextWindowTokens: options.contextWindowTokens }
                : {}),
            }),
      },
    };
  });
  const authorize = jest.fn(async (): Promise<ConsentDecision> => 'authorized');
  const service = createSelectedHealthPatternService({
    selectedAi,
    consent: { authorize },
    tools: options.tools ?? syntheticHealthPatternTools(),
  });
  const records = new Map<string, string>();
  const registry = new LocalEvidenceReferenceRegistry();
  let stillCurrent = true;
  let allowEvidence = true;
  const reads = jest.fn(
    async (_plan: typeof plan, scope: HealthPatternSeries['scope']) => {
      const series = (
        metric: HealthPatternMetric,
        values: readonly number[],
      ): HealthPatternSeries => ({
        scope,
        metric,
        projection: HEALTH_PATTERN_PROJECTION[metric],
        unit: HEALTH_PATTERN_METRICS[metric].unit,
        sourceKey: 'synthetic:' + metric,
        observations: values.map((value, i) => {
          const id = 'private-synthetic-id-' + metric + i;
          const at = new Date(
            Date.parse(window.fromInclusive) + (i * 24 + 12) * 60 * 60 * 1000,
          ).toISOString();
          records.set(id, 's0');
          const reference: EvidenceReference = {
            sourceKind: 'personal_record',
            sourceId: id,
            evidenceId: id,
            sourceRevision: 's0',
            evidenceRevision: 's0',
            locator: { kind: 'record', id },
            effectiveTime: at,
            reviewState: 'reviewed',
          };
          const alias = registry.add({
            reference,
            content: 'Raw synthetic note excluded from model',
            validate: async () => allowEvidence && records.get(id) === 's0',
            readSource: async () => ({ status: 'changed' }),
          });
          const refs: [EvidenceReference] = [alias];
          return {
            from: at,
            through: at,
            count: 1,
            value,
            sourceKey: 'synthetic:' + metric,
            references: refs,
          };
        }),
      });
      return {
        status: 'ready' as const,
        reproveScope: async () => true,
        reproveSourceOwner: async () => true,
        registry,
        exposure: series('steps', [0, 20, 30, 40, 500, 600, 700, 800]),
        outcome: series('body-mass', [70, 70, 70, 70, 73, 73, 73, 73]),
      };
    },
  );
  const signal = new AbortController().signal;
  const isCurrent = () => stillCurrent;
  const prepare = (prepared = question) =>
    service.prepare({
      question: prepared,
      window,
      isCurrent,
      readSelectedSeries: reads,
    });
  return {
    window,
    provider,
    question,
    untouched,
    service,
    prepare,
    reads,
    selectedAi,
    generate,
    authorize,
    replaceAndRestoreSelection: () => {
      revision += 2;
      for (const listener of listeners) listener();
    },
    signal,
    isCurrent,
    retire: () => {
      stillCurrent = false;
    },
    revoke: () => {
      allowEvidence = false;
    },
  };
}
