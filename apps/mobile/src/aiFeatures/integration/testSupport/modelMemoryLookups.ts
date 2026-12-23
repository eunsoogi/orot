import type { EvidenceSearchTool } from '@orot/agent-runtime';
import { createConversationToolBundle } from '../../../conversationTools/conversationToolBundle';
import { memoryLookupQuery } from '../../../memory/testSupport/storedMemoryKinds';
import { openLocalAgentMemoryDatabase } from '../../../storage/secureDatabase';
import { createSymptomSummaryStorage } from '../../../storage/symptomSummaryStorage';
import { bindOwnedLiveConversationInvocation } from '../../../voiceConversation/ownedLiveConversationInvocation';
import { canonicalLiveCommonRegistration } from '../../../voiceConversation/ownedLiveConversationDeclarations';
import { prepareAnalysisFeatureToolScope } from '../analysisFeatureToolScope';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { createHealthPatternToolSource } from '../healthPatternSharedTools';
import { openAiFeatureLocalData, type AiFeatureLocalData } from '../localData';
import { privateEvidenceRagForTurn } from '../privateEvidenceRag';
import { createResearchInputTracker } from '../researchInputTracker';
import { createSummaryArtifactDiscovery } from '../summaryArtifactDiscovery';
import { createSelectedExternalEvidence } from '../selectedExternalEvidence';
import { onDevice } from './conversationToolOfferRequests';
import { publicEvidenceFixture } from './publicWebEvidenceTestSupport';

const signal = new AbortController().signal;

/** The app's own local data. Saved reports use the app's reader too; only its
 * lazy module load, which this test runner cannot do, is replaced. */
async function openData(): Promise<AiFeatureLocalData> {
  const database = await openLocalAgentMemoryDatabase();
  const data: AiFeatureLocalData = {
    ...(await openAiFeatureLocalData()),
    summaryArtifactDiscovery: async registry =>
      createSummaryArtifactDiscovery({
        database,
        storage: createSymptomSummaryStorage(database),
        data,
        registry,
      }),
  };
  return data;
}

/** Bind the index to this turn's aliases, as the feature services do. */
async function turnData() {
  const data = await openData();
  const registry = new LocalEvidenceReferenceRegistry();
  const rag = privateEvidenceRagForTurn(data.rag, registry);
  return { data: { ...data, rag }, registry };
}

/** The real tool list of each purpose that shares the Conversation reads, with
 * the registry that proves its results current.
 * Nothing here chooses, filters or ranks a memory. */
export const memoryLookupPurposes = {
  async Conversation() {
    const { data, registry } = await turnData();
    const { tools } = createConversationToolBundle({
      data,
      registry,
      researchInputs: createResearchInputTracker(registry, data),
      publicSearchSucceeded: false,
    });
    return { tools, registry };
  },
  async 'a voice call'() {
    const registration = canonicalLiveCommonRegistration({
      policy: 'common-tools-v5',
    } as never).tools;
    const turn = await turnData();
    const bound = bindOwnedLiveConversationInvocation({
      ...turn,
      registration,
      current: () => true,
      permits: tool => registration.some(item => item.name === tool.id),
      beforeRead: async () => true,
    });
    if (!bound) throw new Error('Missing voice call tools');
    return { tools: bound.tools, registry: turn.registry };
  },
  async 'Disease Possibility'() {
    const { data, registry } = await turnData();
    const { selected, consent } = publicEvidenceFixture();
    const prepared = await prepareAnalysisFeatureToolScope({
      selected,
      consent,
      external: createSelectedExternalEvidence({
        selected,
        consent,
        literature: { search: async () => ({ status: 'empty' }) },
        literatureConsent: { authorize: async () => 'denied' },
      }),
      data,
      registry,
      researchInputs: createResearchInputTracker(registry, data),
      runId: 'synthetic-run',
      signal,
    });
    return { tools: prepared.tools, registry };
  },
  async 'Health Pattern Finder'() {
    const source = createHealthPatternToolSource(openData);
    const registry = new LocalEvidenceReferenceRegistry();
    const { tools } = await source({ selected: onDevice, registry });
    return { tools, registry };
  },
};
export const memoryLookupPurposeNames = Object.keys(
  memoryLookupPurposes,
) as (keyof typeof memoryLookupPurposes)[];

/** Calls one tool the way a workflow step does, always within the same run. */
export async function callMemoryTool(
  tools: readonly EvidenceSearchTool[],
  id: string,
  input: Readonly<Record<string, string>> = { query: memoryLookupQuery },
  resultLimit = 6,
) {
  const tool = tools.find(value => value.id === id);
  if (!tool) throw new Error('Missing tool: ' + id);
  const batch = await tool.search({
    operationRunId: 'synthetic-run',
    operationKey: 'lookup',
    input,
    allowedScope: { sourceKinds: [tool.sourceKind] },
    resultLimit,
    maxPayloadBytes: 20000,
    signal,
  });
  if ('status' in batch) throw new Error('Unexpected consent result');
  return batch;
}
