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
import type { EvidenceSearchTool } from '@orot/agent-runtime';
import type { AiFeatureLocalData } from '../../../aiFeatures/integration/localData';

/**
 * `overviewHealthSummaryFixture` with imported medical documents: a
 * deterministic synthetic summary run. With `documents`, the scripted
 * response also searches imported medical documents for `query` after setting
 * the period and cites every returned excerpt, quoting `finding`. Kept apart
 * so the shared fixture's signature stays unchanged.
 */
export async function overviewHealthSummaryDocumentFixture(documents?: {
  readonly query: string;
  readonly finding: string;
  /** Cite only the document excerpts; the period record stays an input. */
  readonly documentsOnly?: boolean;
  readonly data: (
    database: Awaited<ReturnType<typeof healthContextFixture>>['database'],
  ) => Partial<AiFeatureLocalData>;
}) {
  const f = await healthContextFixture();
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
    const documentItems = documents
      ? await searchDocuments(
          options.tools,
          documents.query,
          invocation!.signal!,
        )
      : [];
    const cited = documents?.documentsOnly
      ? documentItems
      : [item, ...documentItems];
    return {
      status: 'workflow',
      result: {
        status: 'result',
        value: {
          ...f.saved.analysis,
          hypotheses: f.saved.analysis.hypotheses.map(section => ({
            ...section,
            ...(documents
              ? { summary: `${section.summary} ${documents.finding}` }
              : {}),
            supportingEvidence: cited,
          })),
        },
        // Every read input stays in the lineage, cited or not.
        checkpoint: { evidenceReferences: [item, ...documentItems] },
        citations: cited,
      },
    } as never;
  };
  const synthesize = jest.fn(runner);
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
      ...documents?.data(f.database),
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
  };
}

async function searchDocuments(
  tools: readonly EvidenceSearchTool[],
  query: string,
  signal: AbortSignal,
) {
  const tool = tools.find(
    candidate => candidate.id === 'local-medical-documents',
  );
  if (!tool) throw new Error('Missing synthetic document tool');
  const batch = await tool.search({
    operationRunId: 'summary',
    operationKey: 'documents',
    input: { query },
    allowedScope: { sourceKinds: ['personal_record'] },
    resultLimit: 8,
    maxPayloadBytes: 20480,
    signal,
  });
  if ('status' in batch || !batch.items.length)
    throw new Error('Missing synthetic document excerpt');
  return batch.items;
}
