import {
  coldRagFactoryVersion,
  coldRagFactoryVersions,
} from './coldNativeReportOutput';
import { routedPossibilityAnalysisBaseVersion } from '../../ragConversation/compactRoutedPossibilityPrompt';
import { conversationPhotoContextLines } from '../../healthEvidence/conversationEvidenceText';
import { coldActionContracts } from './restoreColdConversationActions';
import type {
  EvidenceBatch,
  MultiAgentWorkflowOptions,
} from '@orot/agent-runtime';
import type { JsonObject } from '@orot/model-runtime';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import type { createResearchInputTracker } from './researchInputTracker';
import type { conversationExternalEvidence } from '../../conversationTools/conversationExternalEvidence';
import { overviewStepChangeLocator } from './overviewStepChangeEvidence';
import { captureConversationSources } from './captureConversationSources';
import { answerReads, type DialogueReads } from './answerReads';
import { namingWhatWasRead, readMemories } from './readMemories';
import { captureTurnOrigin, type TurnOrigin } from './savedTurnOrigin';
import { overviewSummaryView } from '../../conversationTools/overviewSummaryReceipt';

/** Bump when the allowlisted task/tool factory semantics change; no stored functions or grants. */
export const COLD_RAG_FACTORY_VERSION = coldRagFactoryVersions.legacy;

type ColdRagConversationInput = {
  registry: LocalEvidenceReferenceRegistry;
  tracker: ReturnType<typeof createResearchInputTracker>;
  external: ReturnType<typeof conversationExternalEvidence>;
  sessionId: string;
  operationRunId: string;
  /** IDs must come from this request's protected tool-event/journal rows, not model text. */
  knownCallIds: readonly string[];
  batches: readonly EvidenceBatch[];
  options: MultiAgentWorkflowOptions<unknown>;
  artifactPaging?: import('./artifactPagingSnapshot').ArtifactPagingSnapshot;
  researchPaging?: import('./researchPagingState').ResearchPagingSnapshot;
  /** Who asked, because it decides the tools and the saves. */
  origin?: TurnOrigin;
  /** What came in with the question. */
  dialogue?: DialogueReads;
  signal: AbortSignal;
};

const readsOf = (input: ColdRagConversationInput) =>
  answerReads(
    input.registry,
    [input.options.initialEvidence, ...input.batches],
    input.dialogue,
  );

/** Capture current local provenance before storage's epoch/claim fence, without external dispatch. */
export const captureColdRagConversationState = (
  input: ColdRagConversationInput,
) =>
  namingWhatWasRead(
    () => readMemories(input.registry.snapshot().entries, input.batches),
    () => readsOf(input),
    () => captureState(input),
  );

async function captureState(
  input: ColdRagConversationInput,
): Promise<JsonObject> {
  // Earlier Conversation photos were read under a live image lease that a cold
  // restore cannot prove again, so their observations are never written here.
  if (conversationPhotoContextLines(input.options.context))
    throw new Error(
      'Conversation photo context requires a fresh protected lookup.',
    );
  const registry = input.registry.snapshot();
  if (
    registry.entries.some(
      ({ original: { locator } }) =>
        locator &&
        typeof locator === 'object' &&
        !Array.isArray(locator) &&
        'view' in locator &&
        locator.view === 'prepared_visit_questions',
    )
  )
    throw new Error(
      'The live prepared review requires a fresh protected lookup.',
    );
  if (
    registry.entries.some(({ original }) => {
      const locator = original.locator;
      return (
        locator &&
        typeof locator === 'object' &&
        !Array.isArray(locator) &&
        'kind' in locator &&
        (locator.kind === 'live_next_appointment' ||
          locator.kind === 'overview_steps' ||
          overviewStepChangeLocator(locator) ||
          locator.kind === 'overview_body_mass' ||
          locator.kind === 'overview_sleep_episode' ||
          locator.kind === 'overview_workout_duration' ||
          ('view' in locator &&
            (locator.view === 'overview_daily_report' ||
              locator.view === overviewSummaryView ||
              locator.view === 'overview_possibility')))
      );
    })
  )
    throw new Error(
      'The selected Overview result requires a fresh protected lookup.',
    );
  const captured = captureConversationSources(
    registry.entries.map(value => value.alias),
    input.registry,
  );
  if (input.signal.aborted)
    throw new Error('Cold provenance capture cancelled.');
  const scope = input.registry.toolReferences.snapshotScope(
    { sessionId: input.sessionId, operationRunId: input.operationRunId },
    input.knownCallIds,
    reference => input.registry.resolve(reference),
  );
  const task = input.options.task;
  const clinicalVersion = routedPossibilityAnalysisBaseVersion({
    taskVersion: task.taskVersion,
    ...('analysisClinicalVersion' in task
      ? { analysisClinicalVersion: task.analysisClinicalVersion }
      : {}),
  });
  return JSON.parse(
    JSON.stringify({
      factoryVersion: coldRagFactoryVersion(input.options),
      origin: captureTurnOrigin(input.origin),
      invocation: {
        request: input.options.request,
        actions: coldActionContracts(input.options.actions),
        context: input.options.context ?? null,
        initialEvidence: input.options.initialEvidence,
        initialSearch: input.options.initialSearch ?? null,
        task: {
          taskType: input.options.task.taskType,
          taskVersion: task.taskVersion,
          ...(clinicalVersion
            ? { analysisClinicalVersion: clinicalVersion }
            : {}),
        },
        photo: input.options.photoInput
          ? { evidenceIds: [...input.options.photoInput.evidenceIds] }
          : null,
      },
      ...(input.artifactPaging ? { artifactPaging: input.artifactPaging } : {}),
      ...(input.researchPaging ? { researchPaging: input.researchPaging } : {}),
      registry,
      sources: captured.sources,
      reads: readsOf(input),
      research: input.tracker.snapshot(),
      scope,
      external: input.external.snapshot(),
      evidenceBatches: input.batches,
    }),
  );
}

/** The resumed factory requires a complete protected reconstruction. */
export function assertColdRagFactoryState(saved: JsonObject) {
  if (
    !saved.external ||
    typeof saved.external !== 'object' ||
    Array.isArray(saved.external) ||
    !saved.registry ||
    !saved.research ||
    !saved.scope ||
    !Array.isArray(saved.sources) ||
    !Array.isArray(saved.evidenceBatches)
  )
    throw new Error('Incomplete protected cold factory state.');
}
