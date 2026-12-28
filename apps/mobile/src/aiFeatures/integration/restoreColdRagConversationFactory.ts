import { coldNativeReportAdmission } from './coldNativeReportOutput';
import { guidedLookupTools } from '../../ragConversation/guidedLookupTask';
import { restoreColdRoutedPossibilityTask } from './restoreColdRoutedPossibilityTask';
import { optionalPossibilityLiteratureRequest } from '../../ragConversation/literatureIntent';
import { requestsRoutedPossibilityReport } from '../../ragConversation/structuredPossibilityReport';
import { bindPossibilityClinicalRelevance } from '../../ragConversation/possibilityClinicalRelevance';
import * as dialogue from './coldPromptDialogue';
import {
  coldSelectedModelIdentity as modelIdentity,
  coldReportSelection as coldPick,
} from './coldSelectedModelIdentity';
import { restoreConversationRequestBudget as restoreBudget } from './restoreConversationRequestBudget';
import { coldArtifactPaging } from './artifactPagingSnapshot';
import { restoreColdConversationActions } from './restoreColdConversationActions';
import { coldToolPolicy } from './coldToolPolicy';
import { restoreColdPhotoExecution } from './restoreColdPhotoExecution';
import { readColdConversationSearch } from './coldConversationSearch';
import { budgetAfterPublicSearch } from './defaultPublicSearch';
import { validateColdRagBatches } from './validateColdRagBatches';
import type * as Runtime from '@orot/agent-runtime';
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
import { bindBesideDeclared } from '../../conversationTools/offeredToolCompletion';
import { createConversationToolBundle } from '../../conversationTools/conversationToolBundle';
import { guardHistory } from './conversationHistoryProviderGuard';
import { revalidateWithLocalDeletionGuard } from './deletionAwareEvidence';
import { captureColdRagConversationState } from './coldRagConversationState';
import {
  restoreColdRagInvocation,
  type ColdRagInput,
} from './restoreColdRagInvocation';
export async function restoreColdRagConversationFactory(input: ColdRagInput) {
  const { descriptor: d, dependencies: deps, signal } = input;
  const { saved, original, routedAnalysis, task, photo, nativeReportOutput } =
    restoreColdRagInvocation(input);
  const { select, selected } = await coldPick(input, routedAnalysis);
  const data = await deps.loadLocalData();
  const lease = dialogue.coldSessionLease(d);
  const dialogueCurrent = await dialogue.createColdPromptDialogueGuard(
    saved.completion,
    data,
    lease,
    { selected, context: original.context },
  );
  const registry = await restoreColdConversationRegistry({
    snapshot: saved.registry as unknown as EvidenceRegistrySnapshot,
    sources: saved.sources as unknown as readonly ConversationArtifactSource[],
    ...(photo ? { photo } : {}),
    data,
    signal,
  });
  const { sessionId, operationRunId } = d.manifest;
  const scope = { sessionId, operationRunId };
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
    optionalReportLiterature:
      !photo &&
      original.context?.explicitPossibilityChoice === true &&
      optionalPossibilityLiteratureRequest(
        original.request,
        original.context.intent,
      ),
    restored: saved.external as unknown as SelectedExternalEvidenceSnapshot,
  });
  const publicSearch = readColdConversationSearch(saved);
  const bundle = createConversationToolBundle({
    data,
    registry,
    observer: input.observer,
    researchInputs: tracker,
    externalTools: external.tools,
    selected,
    artifactPaging: coldArtifactPaging(d, input.observer),
    ...coldToolPolicy(input, publicSearch),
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
  const saves = await restoreColdConversationActions({
    ...{ ...input, data, registry, selected, dialogueCurrent },
    ...{ baseExecution: execution, readFacts: bundle.readFacts },
    literatureOnly: publicSearch?.literatureOnly,
  });
  const aliases = registry.snapshot().entries.map(value => value.alias);
  const historyIsCurrent = async () =>
    !signal.aborted &&
    ((await dialogueCurrent?.(signal)) ?? true) &&
    (!aliases.length || (await registry.revalidateEvidence(aliases, signal)));
  let options: Runtime.MultiAgentWorkflowOptions<GroundedRagAnswer> = {
    ...guardHistory(saves.execution, historyIsCurrent, true),
    tools: guidedLookupTools(task, execution.tools, true),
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
    request: original.request,
    context: original.context as JsonObject,
    initialEvidence: original.initialEvidence as Runtime.EvidenceBatch,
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
  const routed = routedAnalysis
    ? restoreColdRoutedPossibilityTask(
        options,
        original.context,
        selected.option,
        routedAnalysis,
        registry,
      )
    : undefined;
  options = await dialogue.withColdSessionBlock(
    routed?.options ?? restoreBudget(options, d.exactInput, selected.option),
    { data, lease, option: selected.option },
  );
  await validateColdRagBatches(
    saved.evidenceBatches as unknown as Runtime.EvidenceBatch[],
    options,
    external,
    signal,
    registry,
    routed?.recover,
  );
  const expectedSelection = modelIdentity(selected, options.execution.budget);
  const admitNativeReport = coldNativeReportAdmission(
    nativeReportOutput,
    selected,
    options,
  );
  if (
    continuationInput(options) !== d.exactInput ||
    !(await historyIsCurrent())
  )
    throw new Error('Cold invocation no longer matches current policy.');
  return {
    options,
    saves,
    admitNativeReport,
    submittedInput: photo?.submitted,
    publicSearch,
    registry,
    bundle,
    historyIsCurrent,
    dialogueCurrent,
    async validateSelection(current: AbortSignal) {
      const selection = current.aborted ? undefined : await select(current);
      if (
        !selection ||
        modelIdentity(selection, options.execution.budget) !==
          expectedSelection ||
        admitNativeReport?.current(selection) === false ||
        current.aborted ||
        !(await historyIsCurrent())
      )
        throw new Error('Cold selection or original sources changed.');
    },
    capture: async (
      batches: readonly Runtime.EvidenceBatch[],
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
        origin: input.observer,
        signal,
      })),
      ...(publicSearch ? { publicSearch: { ...publicSearch } } : {}),
    }),
  };
}
