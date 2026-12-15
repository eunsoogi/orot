import type { ConversationSessions } from '../../../ragConversation/conversationSessions';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import type { runDiseaseHypothesisAnalysis } from '../../../diseaseHypotheses/task';
import type { AiFeatureServiceDependencies } from '../../../aiFeatures/integration/featureServices';
import { createAiFeatureServices } from '../../../aiFeatures/integration/featureServices';
import {
  apple,
  consent,
  localData,
  selectionStore,
} from '../../../aiFeatures/integration/testSupport/featureServiceFixtures';
import {
  healthContextFixture,
  window,
} from '../../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';

export async function overviewHealthSummaryFixture(
  databasePath?: string,
  syntheticPeriodObservations = 0,
  openDatabase?: typeof openSqliteTestDatabase,
) {
  const f = await healthContextFixture(
    undefined,
    databasePath,
    undefined,
    syntheticPeriodObservations,
    undefined,
    openDatabase,
  );
  const artifactStorage = createConversationArtifactStorage(f.database);
  const runner: typeof runDiseaseHypothesisAnalysis = async (
    options,
    _inventory,
    invocation,
  ) => {
    const batch = await options.tools[0]!.search({
      operationRunId: 'summary',
      operationKey: 'read',
      input: { window, topics: ['measurements'] },
      allowedScope: { sourceKinds: ['personal_record'] },
      resultLimit: 8,
      maxPayloadBytes: 20480,
      signal: invocation!.signal!,
    });
    if ('status' in batch || !batch.items[0])
      throw new Error('Missing synthetic period');
    const item = batch.items[0];
    return {
      status: 'workflow',
      result: {
        status: 'result',
        value: {
          ...f.saved.analysis,
          hypotheses: f.saved.analysis.hypotheses.map(section => ({
            ...section,
            supportingEvidence: [item],
          })),
        },
        checkpoint: { evidenceReferences: [item] },
        citations: [item],
      },
    } as never;
  };
  const synthesize = jest.fn(runner);
  /** Exercise the stock failed-provider outcome without contacting a provider. */
  const failNextProvider = () => {
    synthesize.mockImplementationOnce(async ({ execution }) => ({
      status: 'workflow',
      result: {
        status: 'unavailable',
        providerErrorCode: 'provider_unavailable',
        reason: 'Synthetic provider unavailable',
        checkpoint: {
          operationRunId: execution.operationRunId,
          providerId: execution.providerId,
          modelId: execution.modelId,
          allowedScope: execution.allowedScope,
          budget: execution.budget,
          phase: 'complete',
          modelCalls: 1,
          toolCalls: 0,
          researchCycles: 0,
          evidenceReferences: [],
          terminal: true,
        },
      },
    }));
  };
  // Keep the real period lookup but withdraw its admission before persistence.
  const failNextValidation = () => {
    synthesize.mockImplementationOnce(async (...args) => {
      const outcome = await runner(...args);
      if (outcome.status !== 'workflow' || outcome.result.status !== 'result')
        throw new Error('Missing synthetic result');
      return {
        ...outcome,
        result: {
          ...outcome.result,
          checkpoint: {
            ...outcome.result.checkpoint,
            evidenceReferences: [],
          },
        },
      };
    });
  };
  const dependencies: AiFeatureServiceDependencies = {
    selectedAi: {
      selectionStore: selectionStore({
        providerId: apple.provider.id,
        modelId: apple.modelId,
      }),
      loadAppleOption: async () => apple,
    },
    loadLocalData: async () => ({
      ...localData([]).data,
      readHealthContext: f.read,
      openConversationArtifactStorage: async () => artifactStorage,
    }),
    summaryStorage: async () => f.storage,
    diseaseRunner: synthesize,
    createOperationRunId: () => 'summary',
  };
  const services = createAiFeatureServices(consent, dependencies);
  return {
    ...f,
    artifactStorage,
    openStorage: async () => artifactStorage,
    services,
    dependencies,
    synthesize,
    failNextProvider,
    failNextValidation,
  };
}

/** The mounted App can queue simultaneous root and pushed report transactions
 * on one owner; use the real SQLite fixture that serializes them like op-sqlite. */
export function overviewAppHealthSummaryFixture() {
  return overviewHealthSummaryFixture(undefined, 0, openSqliteTestDatabase);
}

export function latestSummarySaveStatus(store: ConversationSessions) {
  const { activeId, sessions } = store.getSnapshot();
  return sessions
    .find(s => s.id === activeId)!
    .messages.filter(m => m.healthSummary)
    .at(-1)?.healthSummary?.analysis.savedSummary?.status;
}
