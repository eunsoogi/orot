import type { ExecutionConsentPort } from '@orot/agent-runtime';
import { selectedAppleReportContext } from './selectedAppleReportContext';
import type { EvidenceCoverage } from '@orot/agent-runtime';
import { observeVisitPreflight } from './visitPreflightDiagnostics';
import {
  prepareVisitRouteContext,
  samePreparedVisit,
  finishVisitPreparation,
} from './visitRoutePreparation';
import type { OutboundProcessingRequest } from '@orot/agent-runtime';
import type { AiWorkflowObserver } from '../../agent/workflowActivity';
import type { Appointment } from '@orot/domain';
import { runVisitQuestionWorkflow } from '../../agent/visitQuestions/workflow';
import type { VisitQuestionEvidenceItem } from '../../agent/visitQuestions/taskContract';
import type { ProviderSelection } from '../../providers/selection/types';
import type { SelectedAiResolution } from './provider';
import { nextVisitQuestionsCopy as copy } from '../../nextVisitQuestions/copy';
import type { GenerationOutcome } from '../../nextVisitQuestions/types';
import { saveVisitQuestionRoute } from './visitQuestionsRouteSave';
import { visitRouteGenerationResult } from './visitQuestionsRouteResult';
import {
  runVisitWithConversationEvidence,
  type VisitConversationEvidence,
} from './visitConversationEvidenceRun';
import { visitQuestionPublicSearch } from './visitQuestionPublicSearch';
import { loadVisitQuestionAppointment } from './visitQuestionAppointment';
import {
  currentEvidenceCaveats,
  type EvidenceCoverageState,
} from './visitEvidenceCaveats';
import type {
  VisitQuestionRouteSaveInput,
  VisitQuestionRouteSaveResult,
} from './visitQuestionsRouteSave';
import type { AiFeatureServices } from './featureServices';

type ReadySelection = Extract<SelectedAiResolution, { status: 'ready' }>;
type PreparedContext = Awaited<
  ReturnType<
    typeof import('../../agent/visitQuestions/localContext').prepareUpcomingVisitQuestionContext
  >
>;
type ReadyContext = Extract<PreparedContext, { status: 'ready' }>;
type ReadyGeneration = Extract<
  GenerationOutcome<VisitQuestionEvidenceItem>,
  { status: 'ready' }
>;
export type VisitQuestionRouteGeneration =
  | (ReadyGeneration & {
      readonly validateSource: (
        reference: VisitQuestionEvidenceItem,
        signal: AbortSignal,
      ) => Promise<boolean>;
      readonly unreadCoverage?: readonly EvidenceCoverage[];
      /** Photo and meal omission lines, shown locally above the card. */
      readonly localNotices?: readonly string[];
    })
  | (Extract<
      GenerationOutcome<VisitQuestionEvidenceItem>,
      { readonly message: string }
    > & {
      readonly status: 'no_evidence';
      readonly emptyScope: 'recent_local_health';
    })
  | Exclude<GenerationOutcome<VisitQuestionEvidenceItem>, { status: 'ready' }>;

export interface VisitQuestionRouteGenerationInput {
  readonly generatedArtifactTools?: AiFeatureServices['generatedArtifactTools'];
  readonly appointment: Appointment;
  readonly beforeResearch?: () => Promise<boolean>;
  readonly isCurrentOwner?: () => boolean;
  readonly request?: string;
  readonly directOverview?: boolean;
  readonly selectedAi: ReadySelection;
  readonly consent?: ExecutionConsentPort;
  readonly confirmConsent: (
    request: OutboundProcessingRequest,
  ) => Promise<boolean>;
  readonly signal: AbortSignal;
  readonly observer?: AiWorkflowObserver;
  readonly registerToolSource?: AiFeatureServices['registerVisitQuestionSource'];
}

export interface VisitQuestionRouteOperations {
  loadAppointment(
    now: string,
    appointmentId?: string,
  ): Promise<Appointment | null>;
  generate(
    input: VisitQuestionRouteGenerationInput,
  ): Promise<VisitQuestionRouteGeneration>;
  save(
    input: VisitQuestionRouteSaveInput,
  ): Promise<VisitQuestionRouteSaveResult>;
}

function revalidateSource(context: ReadyContext) {
  return async (reference: VisitQuestionEvidenceItem, signal: AbortSignal) =>
    !signal.aborted && (await context.revalidateEvidence([reference]));
}

async function generate(
  input: VisitQuestionRouteGenerationInput,
): Promise<VisitQuestionRouteGeneration> {
  if (input.signal.aborted) return { status: 'cancelled' };
  const context = await observeVisitPreflight('preflight_context', () =>
    prepareVisitRouteContext(input.appointment.id, input.signal),
  );
  if (input.signal.aborted || context.status === 'cancelled')
    return { status: 'cancelled' };
  if (context.status !== 'ready')
    return { status: 'unavailable', message: copy.appointment.none };
  if (!samePreparedVisit(context.appointment, input.appointment)) {
    return {
      status: 'refresh_required',
      message: copy.generation.refreshRequired,
    };
  }

  const preparation = await finishVisitPreparation(context, input);
  if (preparation === 'cancelled') return { status: preparation };
  if (preparation === 'refresh_required')
    return { status: preparation, message: copy.generation.refreshRequired };
  const publicSearch = await observeVisitPreflight('preflight_public', () =>
    visitQuestionPublicSearch({
      selected: input.selectedAi,
      confirm: input.confirmConsent,
      consent: input.consent,
      query: context.query,
      signal: input.signal,
    }),
  );
  if (
    publicSearch.result.status === 'cancelled' ||
    input.isCurrentOwner?.() === false
  )
    return { status: 'cancelled' };

  const collections: EvidenceCoverageState[] = [context.evidence];
  const generated = await observeVisitPreflight(
    'preflight_artifacts',
    async () => input.generatedArtifactTools?.(),
  );
  if (input.signal.aborted || input.isCurrentOwner?.() === false)
    return { status: 'cancelled' };
  const periodTool = context.healthContextTool;
  const workflowContext: ReadyContext = {
    ...context,
    async revalidateEvidence(references) {
      const artifactReferences = references.filter(reference =>
        generated?.owns(reference),
      );
      const localReferences = references.filter(
        reference => !generated?.owns(reference),
      );
      // The generation signal is aborted on completion; later source opening needs a fresh validation signal.
      return (
        (!artifactReferences.length ||
          Boolean(
            generated &&
            (await generated.validate(
              artifactReferences,
              new AbortController().signal,
            )),
          )) &&
        (!localReferences.length ||
          (await context.revalidateEvidence(localReferences)))
      );
    },
    ...(periodTool
      ? {
          healthContextTool: {
            ...periodTool,
            async search(request) {
              const batch = await periodTool.search(request);
              // Real period limits are coverage gaps, unlike an ordinary top-k raw-record selection.
              if (!('status' in batch))
                collections.push({ batch, memoryStatus: 'not_searched' });
              return batch;
            },
          },
        }
      : {}),
    async searchEvidence(query, maxEvidenceItems, sourceKind, signal) {
      const result = await context.searchEvidence(
        query,
        maxEvidenceItems,
        sourceKind,
        signal,
      );
      // Personal-search gaps and conflicts must reach the review beside its questions.
      collections.push(result);
      return result;
    },
  };
  const artifacts = generated?.tools.some(
    tool => tool.sourceKind === 'generated_artifact',
  );
  let conversation!: VisitConversationEvidence;
  const result = await runVisitWithConversationEvidence({
    selected: input.selectedAi,
    artifacts: artifacts === true,
    metadata: context.evidence.metadataByCitation,
    signal: input.signal,
    run: async value => {
      conversation = value;
      return runVisitQuestionWorkflow({
        prepared: workflowContext,
        request: input.request,
        directOverview: input.directOverview,
        generatedTools: [
          ...(generated?.tools ?? []),
          ...(value.tool ? [value.tool] : []),
        ],
        includesMeals: value.includesMeals,
        selection: input.selectedAi.selection as ProviderSelection,
        providerOptions: [input.selectedAi.option],
        nativeReportContext: selectedAppleReportContext(input.selectedAi),
        recipient: input.selectedAi.recipient,
        // Selection does not imply permission to transmit the resulting health context.
        confirmConsent: input.confirmConsent,
        consent: input.consent,
        reservedPublicSearchCall: publicSearch.spentModelCall,
        signal: input.signal,
        ...(input.observer ? { observer: input.observer } : {}),
        ...(input.registerToolSource
          ? { registerToolSource: input.registerToolSource }
          : {}),
      });
    },
  });
  const caveats = [
    ...currentEvidenceCaveats(collections),
    ...(publicSearch.caveat ? [publicSearch.caveat] : []),
  ];
  if (input.signal.aborted) return { status: 'cancelled' };
  return visitRouteGenerationResult(
    result,
    caveats,
    revalidateSource(workflowContext),
    conversation,
  );
}

export const defaultVisitQuestionRouteOperations: VisitQuestionRouteOperations =
  {
    loadAppointment: loadVisitQuestionAppointment,
    generate,
    save: saveVisitQuestionRoute,
  };
