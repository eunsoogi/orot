import { coldNativeReportAdmission } from './coldNativeReportOutput';
import { guidedLookupTools } from '../../ragConversation/guidedLookupTask';
import { restoreColdPossibilityOptions } from './restoreColdRoutedPossibilityTask';
import { optionalPossibilityLiteratureForContext } from '../../ragConversation/literatureIntent';
import { requestsRoutedPossibilityReport } from '../../ragConversation/structuredPossibilityReport';
import { bindPossibilityClinicalRelevance } from '../../ragConversation/possibilityClinicalRelevance';
import { restoreMeasuredColdDialogue } from './restoreMeasuredColdDialogue';
import * as dialogue from './coldPromptDialogue';
import {
  coldSelectedModelIdentity as modelIdentity,
  coldReportSelection as coldPick,
} from './coldSelectedModelIdentity';
import type { ColdRagCompletion } from './coldRagCompletion';
import { dialogueReads } from './dialogueReads';
import { coldArtifactPaging } from './artifactPagingSnapshot';
import { restoreColdConversationActions } from './restoreColdConversationActions';
import { coldToolPolicy } from './coldToolPolicy';
import { restoreColdPhotoExecution } from './restoreColdPhotoExecution';
import { readColdConversationSearch } from './coldConversationSearch';
import { budgetAfterPublicSearch } from './defaultPublicSearch';
import { validateColdRagBatches } from './validateColdRagBatches';
import type * as Runtime from '@orot/agent-runtime';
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
import { coldRestoredStateCapture } from './coldRestoredStateCapture';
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
  const registry = await restoreColdConversationRegistry({
    snapshot: saved.registry as unknown as EvidenceRegistrySnapshot,
    sources: saved.sources as unknown as readonly ConversationArtifactSource[],
    ...(photo ? { photo } : {}),
    data,
    signal,
  });
  const measured = await restoreMeasuredColdDialogue({
    completion: saved.completion,
    data,
    registry,
    lease,
    signal,
    selected,
    context: original.context,
  });
  if (!measured)
    await dialogue.assertColdPromptDialogue(saved.completion, {
      data,
      lease,
      selected,
      context: original.context,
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
    owner: input.owner,
    optionalReportLiterature:
      !photo &&
      requestsRoutedPossibilityReport({ context: original.context }) &&
      optionalPossibilityLiteratureForContext(
        original.request,
        original.context,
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
    dialogue: () =>
      dialogueReads(saved.completion as unknown as ColdRagCompletion),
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
    ...{ ...input, data, registry, selected },
    ...{ baseExecution: execution, readFacts: bundle.readFacts },
    literatureOnly: publicSearch?.literatureOnly,
    currentHistory: measured?.current,
  });
  let options: Runtime.MultiAgentWorkflowOptions<GroundedRagAnswer> = {
    ...saves.execution,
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
    ...measured?.workflow(execution),
    request: original.request,
    context: original.context,
    initialEvidence: original.initialEvidence as Runtime.EvidenceBatch,
    ...(original.initialSearch
      ? { initialSearch: original.initialSearch }
      : {}),
    task: requestsRoutedPossibilityReport({ context: original.context })
      ? bindPossibilityClinicalRelevance(task, reference =>
          registry.resolve(reference),
        )
      : task,
  };
  const restored = restoreColdPossibilityOptions(options, original, {
    exactInput: d.exactInput,
    option: selected.option,
    routedAnalysis,
    registry,
  });
  options = await dialogue.withColdSelectedContext(restored.options, {
    data,
    lease,
    option: selected.option,
  });
  await validateColdRagBatches(
    saved.evidenceBatches as unknown as Runtime.EvidenceBatch[],
    options,
    external,
    signal,
    registry,
    restored.recover,
  );
  const expectedSelection = modelIdentity(selected, options.execution.budget);
  const admitNativeReport = coldNativeReportAdmission(
    nativeReportOutput,
    selected,
    options,
  );
  if (continuationInput(options) !== d.exactInput || signal.aborted)
    throw new Error('Cold invocation no longer matches current policy.');
  return {
    options,
    saves,
    admitNativeReport,
    submittedInput: photo?.submitted,
    publicSearch,
    registry,
    bundle,
    currentHistory: measured?.current,
    currentCompletion: measured?.completion,
    async validateSelection(current: AbortSignal) {
      const selection = current.aborted ? undefined : await select(current);
      if (
        !selection ||
        modelIdentity(selection, options.execution.budget) !==
          expectedSelection ||
        admitNativeReport?.current(selection) === false ||
        current.aborted
      )
        throw new Error('Cold selection changed.');
    },
    capture: coldRestoredStateCapture({
      input,
      registry,
      tracker,
      external,
      scope,
      bundle,
      options,
      publicSearch,
    }),
  };
}
