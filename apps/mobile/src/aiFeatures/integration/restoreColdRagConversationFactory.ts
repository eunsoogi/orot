import { routedPossibilityBudget } from './routedPossibilityBudget';
import { ownsCanonicalHealthPromptEvidence } from './healthContextEvidence';
import { withCanonicalHealthPromptWitness } from '../../providers/canonicalHealthPromptWitness';
import {
  routedPossibilityAnalysisVersion,
  withRoutedPossibilityAnalysisTask,
} from '../../ragConversation/compactRoutedPossibilityPrompt';
import { requestsRoutedPossibilityReport } from '../../ragConversation/structuredPossibilityReport';
import { bindPossibilityClinicalRelevance } from '../../ragConversation/possibilityClinicalRelevance';
import {
  coldSelectedModelIdentity as modelIdentity,
  createColdPromptDialogueGuard,
} from './coldPromptDialogue';
import { restoreConversationRequestBudget as restoreBudget } from './restoreConversationRequestBudget';
import { coldArtifactPaging } from './artifactPagingSnapshot';
import { restoreColdConversationActions } from './restoreColdConversationActions';
import { restoreColdPhotoExecution } from './restoreColdPhotoExecution';
import { readColdConversationSearch } from './coldConversationSearch';
import { budgetAfterPublicSearch } from './defaultPublicSearch';
import { validateColdRagBatches } from './validateColdRagBatches';
import type {
  EvidenceBatch,
  MultiAgentWorkflowOptions,
} from '@orot/agent-runtime';
import type { JsonObject } from '@orot/model-runtime';
import { continuationInput } from '../../storage/conversationWorkflowContinuationIdentity';
import type { GroundedRagAnswer } from '../../ragConversation/task';
import { restoreColdConversationRegistry } from './restoreColdConversationRegistry';
import type { EvidenceRegistrySnapshot } from './evidenceRegistrySnapshot';
import type { ConversationArtifactSource } from '../../conversationTools/conversationArtifactSources';
import type { ResearchInputTrackerSnapshot } from './researchInputTrackerSnapshot';
import type { ToolReferenceScopeSnapshot } from './toolReferenceScopeSnapshot';
import type { SelectedExternalEvidenceSnapshot } from './selectedExternalEvidence';
import { createResearchInputTracker } from './researchInputTracker';
import { conversationExternalEvidence } from '../../conversationTools/conversationExternalEvidence';
import { createConversationToolBundle } from '../../conversationTools/conversationToolBundle';
import { guardHistory } from './conversationHistoryProviderGuard';
import { revalidateWithLocalDeletionGuard } from './deletionAwareEvidence';
import { captureColdRagConversationState } from './coldRagConversationState';
import {
  restoreColdRagInvocation,
  type ColdRagInput,
} from './restoreColdRagInvocation';
/** Reconstruct only the app-owned RAG task with fresh adapters. Never call send or initial retrieval. */
export async function restoreColdRagConversationFactory(input: ColdRagInput) {
  const { descriptor: d, dependencies: deps, signal } = input;
  const { saved, original, routedAnalysis, task, photo } =
    restoreColdRagInvocation(input);
  const selected = await deps.selectedAi();
  const data = await deps.loadLocalData();
  const dialogueCurrent = await createColdPromptDialogueGuard(
    saved.completion,
    data,
    {
      id: d.manifest.sessionId,
      version: d.manifest.sessionVersion,
    },
  );
  const registry = await restoreColdConversationRegistry({
    snapshot: saved.registry as unknown as EvidenceRegistrySnapshot,
    sources: saved.sources as unknown as readonly ConversationArtifactSource[],
    ...(photo ? { photo } : {}),
    data,
    signal,
  });
  const scope = {
    sessionId: d.manifest.sessionId,
    operationRunId: d.manifest.operationRunId,
  };
  const receipt = registry.toolReferences.restoreScope(
    saved.scope as unknown as ToolReferenceScopeSnapshot,
    scope,
    await input.readKnownCallIds(),
    reference => registry.resolve(reference),
  );
  const tracker = createResearchInputTracker(
    registry,
    data,
    d.manifest.sessionId,
    {
      snapshot: saved.research as unknown as ResearchInputTrackerSnapshot,
      scope: { operationRunId: scope.operationRunId, receipt },
    },
  );
  const external = conversationExternalEvidence({
    selected,
    consent: deps.consent,
    queryConsent: deps.queryConsent,
    externalEvidence: deps.externalEvidence,
    loadLocalData: deps.loadLocalData,
    observer: input.observer,
    researchInputs: tracker,
    restored: saved.external as unknown as SelectedExternalEvidenceSnapshot,
  });
  const publicSearch = readColdConversationSearch(saved);
  const bundle = createConversationToolBundle({
    data,
    registry,
    observer: input.observer,
    researchInputs: tracker,
    externalTools: external.tools,
    artifactPaging: coldArtifactPaging(d, input.observer),
    publicSearchSucceeded: !publicSearch || publicSearch.status === 'success',
    literatureOnly: publicSearch?.literatureOnly,
    researchPaging:
      'researchPaging' in saved
        ? {
            snapshot: saved.researchPaging,
            operationRunId: scope.operationRunId,
          }
        : undefined,
  });
  const base = bundle.prepareExecution({
    selected,
    operationRunId: d.manifest.operationRunId,
    consent: deps.consent,
    external,
  });
  const execution = photo
    ? await restoreColdPhotoExecution({
        base,
        selected,
        data,
        registry,
        signal,
        ...photo,
      })
    : base;
  const aliases = registry.snapshot().entries.map(value => value.alias);
  const historyIsCurrent = async () =>
    !signal.aborted &&
    ((await dialogueCurrent?.(signal)) ?? true) &&
    (!aliases.length || (await registry.revalidateEvidence(aliases, signal)));
  let options: MultiAgentWorkflowOptions<GroundedRagAnswer> = {
    ...guardHistory(execution, historyIsCurrent, true),
    ...(publicSearch
      ? {
          execution: {
            ...execution.execution,
            budget: budgetAfterPublicSearch(
              execution.execution.budget,
              publicSearch,
              publicSearch.charged,
            ),
          },
        }
      : {}),
    actions: await restoreColdConversationActions({
      descriptor: d,
      observer: input.observer,
      data,
      registry,
      signal,
      dialogueCurrent,
    }),
    request: original.request,
    context: original.context as JsonObject,
    initialEvidence: original.initialEvidence as EvidenceBatch,
    ...(original.initialSearch
      ? { initialSearch: original.initialSearch }
      : {}),
    task: requestsRoutedPossibilityReport({ context: original.context })
      ? bindPossibilityClinicalRelevance(task, reference =>
          registry.resolve(reference),
        )
      : task,
    revalidateEvidence: (references, current) =>
      revalidateWithLocalDeletionGuard(
        references,
        current,
        execution.revalidateEvidence,
        reference => registry.resolve(reference),
        deps.deletionRevalidationStorage,
      ),
  };
  if (routedAnalysis) {
    options = routedPossibilityBudget(
      options,
      original.context,
      selected.option,
    );
    const analysisTask = withRoutedPossibilityAnalysisTask(
      options.task,
      { context: original.context },
      options.execution.budget,
    );
    if (analysisTask.taskVersion !== routedPossibilityAnalysisVersion)
      throw new Error('Unsupported cold analysis budget.');
    options = {
      ...options,
      task: withCanonicalHealthPromptWitness(analysisTask, item =>
        ownsCanonicalHealthPromptEvidence(registry, item),
      ),
    };
  } else {
    options = restoreBudget(options, d.exactInput, selected.option);
  }
  await validateColdRagBatches(
    saved.evidenceBatches as unknown as EvidenceBatch[],
    options,
    external,
    signal,
    registry,
  );
  const expectedSelection = modelIdentity(selected, options.execution.budget);
  if (
    continuationInput(options) !== d.exactInput ||
    !(await historyIsCurrent())
  )
    throw new Error('Cold invocation no longer matches current policy.');
  return {
    options,
    submittedInput: photo?.submitted,
    publicSearch,
    registry,
    bundle,
    historyIsCurrent,
    dialogueCurrent,
    async validateSelection(current: AbortSignal) {
      if (
        current.aborted ||
        modelIdentity(await deps.selectedAi(), options.execution.budget) !==
          expectedSelection ||
        current.aborted ||
        !(await historyIsCurrent())
      )
        throw new Error('Cold selection or original sources changed.');
    },
    capture: async (
      batches: readonly EvidenceBatch[],
    ): Promise<JsonObject> => ({
      ...(await captureColdRagConversationState({
        registry,
        tracker,
        external,
        ...scope,
        knownCallIds: await input.readKnownCallIds(),
        batches,
        researchPaging: bundle.generated.researchPagingSnapshot?.(
          scope.operationRunId,
        ),
        artifactPaging: bundle.generated.artifactPagingSnapshot?.(),
        options,
        signal,
      })),
      ...(publicSearch ? { publicSearch: { ...publicSearch } } : {}),
    }),
  };
}
