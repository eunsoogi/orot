import { createConversationToolBundle } from '../../conversationTools/conversationToolBundle';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { openAiFeatureLocalData } from '../../aiFeatures/integration/localData';
import { requireSelectedAi } from '../../aiFeatures/integration/provider';
import { LOCAL_SEARCH_FAILURE_GAP } from '../../aiFeatures/integration/observeLocalSearchFailures';
import { createPrivateEvidenceRag } from '../../aiFeatures/integration/privateEvidenceRag';
import { createResearchInputTracker } from '../../aiFeatures/integration/researchInputTracker';
import {
  apple,
  consent,
} from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { selectedTextProvider } from '../../providers/testSupport/selectedTextProvider';
import { APPLE_PCC_MODEL_ID } from '../../providers/selection/privateCloudCompute';
import { applePrivateCloudComputeProvider } from '../../providers/apple';
import { publicEvidenceFixture } from '../../aiFeatures/integration/testSupport/publicWebEvidenceTestSupport';

/** One model of each kind that the Memory text has to be true for. */
export const lookupModels = {
  'on the device': requireSelectedAi({
    status: 'ready',
    selection: { providerId: apple.provider.id, modelId: apple.modelId },
    provider: apple.provider,
    option: apple,
    modelId: apple.modelId,
    recipient: 'on-device',
    remoteProcessing: false,
  }),
  'on Private Cloud Compute': requireSelectedAi(
    selectedTextProvider(
      applePrivateCloudComputeProvider,
      true,
      APPLE_PCC_MODEL_ID,
    ),
  ),
  'in the cloud': publicEvidenceFixture().selected,
};

export type ModelLookup = {
  readonly tool: string;
  readonly query: string;
  readonly sourceKind: string;
  /** The stored item behind the alias a model gets. */
  readonly storedId: string | undefined;
  readonly content: string;
};

/** Ask every lookup tool of a real Conversation turn each question, over the
 * app's own local data. No model runs: the result is what one would receive.
 * A failed search answers with no items, which would read as "private", so
 * `failed` names each tool that did so. */
export async function modelLookups(
  selected: ReturnType<typeof requireSelectedAi>,
  queries: readonly string[],
): Promise<{ found: ModelLookup[]; failed: string[] }> {
  const local = await openAiFeatureLocalData();
  const registry = new LocalEvidenceReferenceRegistry();
  // As the app does for a turn: the index holds stored IDs, a model aliases.
  const data = { ...local, rag: createPrivateEvidenceRag(local.rag, registry) };
  const bundle = createConversationToolBundle({
    data,
    registry,
    selected,
    researchInputs: createResearchInputTracker(registry, data, 'synthetic'),
    publicSearchSucceeded: false,
  });
  const { tools, execution } = bundle.prepareExecution({
    selected,
    operationRunId: 'lookup',
    consent,
  });
  const found: ModelLookup[] = [];
  const failed = new Set<string>();
  for (const tool of tools)
    for (const query of queries) {
      const input = tool.parseInput({ query });
      // Tools that follow an earlier result take its ID, not a question.
      if (!input) continue;
      const batch = await tool.search({
        operationRunId: 'lookup',
        operationKey: `${tool.id}:${query}`,
        input,
        allowedScope: execution.allowedScope,
        signal: new AbortController().signal,
        resultLimit: 8,
        maxPayloadBytes: 1_000_000,
      });
      if ('status' in batch) throw new Error(`${tool.id} did not answer.`);
      if (
        batch.coverage.some(({ gaps }) =>
          gaps.includes(LOCAL_SEARCH_FAILURE_GAP),
        )
      )
        failed.add(tool.id);
      for (const item of batch.items)
        found.push({
          tool: tool.id,
          query,
          sourceKind: item.sourceKind,
          storedId: registry.resolve(item)?.evidenceId,
          content: item.content,
        });
    }
  return { found, failed: [...failed] };
}
