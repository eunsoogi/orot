import type { SqlDatabase } from '@orot/storage';
import { toolCallingModel } from '../../../conversationTools/testSupport/toolCallingModel';
import { readSelectedOverviewStepEvidence } from '../../../routes/overview/selectedOverviewStepEvidence';
import { createConversationToolBundle } from '../../../conversationTools/conversationToolBundle';
import { createResearchInputTracker } from '../researchInputTracker';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import type { localData } from './featureServiceFixtures';

export function selectedStepReader(database: SqlDatabase) {
  return jest.fn(
    async (
      asOf: Date,
      signal: AbortSignal,
      publish: (
        value: Awaited<ReturnType<typeof readSelectedOverviewStepEvidence>>,
      ) => void,
    ) => {
      await database.transaction(async tx => {
        publish(await readSelectedOverviewStepEvidence(tx, asOf, signal));
      });
      return 'published' as const;
    },
  );
}

export function overviewMetricTool(data: ReturnType<typeof localData>['data']) {
  const registry = new LocalEvidenceReferenceRegistry();
  const signal = new AbortController().signal;
  const ownership = { operationRunId: 'steps', signal };
  const tool = (live: boolean) =>
    createConversationToolBundle({
      selected: toolCallingModel,
      data,
      registry,
      observer: { inputOrigin: 'composer' },
      researchInputs: createResearchInputTracker(registry),
      publicSearchSucceeded: false,
      ...(live ? { preparationOwner: ownership } : {}),
    }).tools.find(selected => selected.id === 'local-personal-records')!;
  return { registry, signal, tool };
}
