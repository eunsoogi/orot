import { conversationGeneratedTools } from './conversationGeneratedTools';
import {
  annotatePublicSearchLimit,
  runDefaultPublicSearch,
} from './defaultPublicSearch';
import { prepareDiseaseSharedTools } from './diseaseSharedTools';
import { toolsFor } from './featureServiceExecution';

type AnalysisToolScopeInput = Omit<
  Parameters<typeof prepareDiseaseSharedTools>[0],
  'feature'
> & {
  readonly summary: boolean;
};

/** Bind the shared Disease offer while preserving the older symptom route. */
export async function prepareAnalysisFeatureToolScope({
  summary,
  ...input
}: AnalysisToolScopeInput) {
  if (!summary) {
    return prepareDiseaseSharedTools({
      ...input,
      feature: 'disease-possibility',
    });
  }
  const { data, registry, researchInputs, external, runId, signal } = input;
  const localTools = researchInputs.wrap([
    ...toolsFor(undefined, data, registry, 6, true),
    ...conversationGeneratedTools(data, registry, undefined).tools,
  ]);
  const publicSearch = await runDefaultPublicSearch({
    tool: external.publicWebTool,
    operationRunId: runId,
    request: '혈압 심박 수면 활동',
    signal,
  });
  return {
    publicSearch,
    refreshExternalToolOffers: undefined,
    external,
    publicWebAttempted: Boolean(external.publicWebTool),
    tools: [
      ...localTools,
      ...(publicSearch.status === 'success' ? external.tools : []),
    ],
    initialEvidence:
      publicSearch.status === 'success'
        ? publicSearch.batch
        : { items: [], coverage: [], conflicts: [] },
    annotate: (outcome: Parameters<typeof annotatePublicSearchLimit>[0]) =>
      annotatePublicSearchLimit(outcome, publicSearch),
  };
}
