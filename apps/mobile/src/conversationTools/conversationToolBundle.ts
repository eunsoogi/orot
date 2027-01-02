import type { ScopedHealthRun } from '../healthEvidence/healthContext/scopedHealthRun';
import {
  createSavedRecordingTranscriptTool,
  type RecordingChoiceTurn,
} from './savedRecordingTranscriptTool';
import {
  withOverviewDailyReportView,
  type OverviewDailyReportLookup,
  type CaptureOverviewDailyReportProtection,
} from './overviewDailyReportView';
import { withOverviewPossibilityView } from './overviewPossibilityView';
import { withOverviewStepView } from './overviewStepView';
import { withOverviewHeartRateView } from './overviewHeartRateView';
import { withNextAppointmentView } from './nextAppointmentView';
import { withPreparedVisitView } from './preparedVisitView';
import { type ConversationEvidenceTool } from './conversationToolContribution';
import { offerConversationTools } from './conversationToolOffer';
import { describeConversationToolRequest } from './conversationToolRequest';
import { unboundToolResults } from './offeredToolCompletion';
import type {
  ConversationToolContext,
  ConversationToolPreparationOwner,
} from './conversationToolContext';
import type { AiFeatureLocalData } from '../aiFeatures/integration/localData';
import type { LocalEvidenceReferenceRegistry } from '../aiFeatures/integration/evidenceRegistry';
import type { createResearchInputTracker } from '../aiFeatures/integration/researchInputTracker';
import { conversationGeneratedTools } from '../aiFeatures/integration/conversationGeneratedTools';
import { observeLocalSearchFailures } from '../aiFeatures/integration/observeLocalSearchFailures';
import {
  bindFeatureEvidenceRevalidation,
  executionOptions,
  toolsFor,
} from '../aiFeatures/integration/featureServiceExecution';

/** A failed local retrieval remains distinguishable from an empty source set. */
export function createConversationToolBundle(input: {
  readonly data: AiFeatureLocalData;
  readonly registry: LocalEvidenceReferenceRegistry;
  readonly scopedRun?: ScopedHealthRun;
  readonly observer?: ConversationToolContext;
  readonly researchInputs: ReturnType<typeof createResearchInputTracker>;
  readonly externalTools?: readonly ConversationEvidenceTool[];
  readonly publicSearchSucceeded: boolean;
  readonly literatureOnly?: boolean;
  /** A voice call keeps one across the reads of the same user request. */
  readonly recordingChoice?: RecordingChoiceTurn;
  readonly preparationOwner?: ConversationToolPreparationOwner;
  /** The model that gets the tools. One that cannot call tools gets none. */
  readonly selected: NonNullable<
    Parameters<typeof describeConversationToolRequest>[0]['selected']
  >;
  readonly overviewDailyReport?: OverviewDailyReportLookup;
  readonly captureOverviewDailyReportProtection?: CaptureOverviewDailyReportProtection;
  readonly artifactPaging?: unknown;
  readonly researchPaging?: { snapshot: unknown; operationRunId: string };
}) {
  let failed = false;
  const generated = conversationGeneratedTools(
    input.data,
    input.registry,
    { conversationScope: input.observer?.conversationScope },
    input.researchPaging,
    input.artifactPaging,
  );
  const external = input.externalTools ?? [];
  // Only a search this turn may still run keeps its adapter: a failed first
  // public lookup, or a literature-only request, sends nothing to the other
  // recipients. Those searches stay listed and answer that there is none.
  const eligibleExternal = input.literatureOnly
    ? external.filter(tool => tool.explicitRoute === 'medical-literature')
    : input.publicSearchSucceeded || !external.some(tool => tool.initialLookup)
      ? external
      : [];
  // The consent-checked search snapshot: whose recipient consent is on. The
  // save pass uses the same snapshot and cannot infer a grant from the observer.
  const readFacts = { searchConsent: external.map(tool => tool.id) };
  const offer = offerConversationTools(
    describeConversationToolRequest({
      observer: input.observer,
      selected: input.selected,
      ...readFacts,
    }),
  );
  const receipt = input.observer?.preparedVisitReceipt;
  const possibility = input.observer?.possibilityReceipt;
  const turn = input.preparationOwner;
  const tools = offer.select([
    ...observeLocalSearchFailures(
      input.researchInputs.wrap([
        ...toolsFor(
          undefined,
          input.data,
          input.registry,
          6,
          true,
          'rag',
          input.scopedRun,
        ).map(tool => {
          if (
            !turn ||
            input.observer?.inputOrigin !== 'composer' ||
            input.observer.expectedVoiceSelection ||
            input.observer.photoInput
          )
            return tool;
          const modelCurrent = () =>
            input.observer?.expectedConversationModel?.isCurrent?.() !== false;
          const { data, registry } = input;
          // Each view extends only its own stock tool and passes others through.
          return withOverviewHeartRateView(
            withOverviewStepView(
              withNextAppointmentView(
                tool,
                data,
                registry,
                turn,
                modelCurrent,
                input.observer?.overviewVisitSelection,
              ),
              data,
              registry,
              turn,
              modelCurrent,
            ),
            data,
            registry,
            turn,
            modelCurrent,
          );
        }),
        ...generated.tools.map(tool => {
          if (
            !turn ||
            input.observer?.inputOrigin !== 'composer' ||
            input.observer.expectedVoiceSelection ||
            input.observer.photoInput ||
            input.literatureOnly
          )
            return tool;
          const modelCurrent = () =>
            input.observer?.expectedConversationModel?.isCurrent?.() !== false;
          const common = {
            data: input.data,
            registry: input.registry,
            operationRunId: turn.operationRunId,
            signal: turn.signal,
            current: () => !turn.signal.aborted && modelCurrent(),
          };
          const prepared = receipt
            ? withPreparedVisitView(tool, { ...common, receipt })
            : tool;
          // These views extend one canonical conversation-artifact schema.
          const withPossibility = possibility
            ? withOverviewPossibilityView(prepared, {
                ...common,
                receipt: possibility,
              })
            : prepared;
          return input.overviewDailyReport &&
            input.captureOverviewDailyReportProtection
            ? withOverviewDailyReportView({
                base: withPossibility,
                data: input.data,
                registry: input.registry,
                feature: input.overviewDailyReport,
                captureProtection: input.captureOverviewDailyReportProtection,
                owner: turn,
                modelCurrent,
              })
            : withPossibility;
        }),
        // A shortcut names no recording, and a picked one has its own route.
        ...(input.data.findSavedRecordings &&
        !input.literatureOnly &&
        input.observer?.inputOrigin !== 'shortcut' &&
        !input.observer?.selectedRecordingTranscript
          ? [
              createSavedRecordingTranscriptTool(
                input.data,
                input.registry,
                input.recordingChoice,
              ),
            ]
          : []),
      ]),
      () => {
        failed = true;
      },
    ),
    ...eligibleExternal,
  ]);
  // Every other offered tool answers with its declared result.
  const declaredResultTools = unboundToolResults(offer, tools, {
    definitions: external,
  });
  return {
    tools,
    readFacts,
    bindRevalidation() {
      return bindFeatureEvidenceRevalidation({ registry: input.registry });
    },
    /** Prepare only from the exact catalog and registry created for this turn.
     * The transport still owns selection, consent, and any later action guards. */
    prepareExecution(
      owner: Pick<
        Parameters<typeof executionOptions>[0],
        'selected' | 'operationRunId' | 'consent' | 'external'
      >,
    ) {
      return executionOptions({
        ...owner,
        tools,
        declaredResultTools,
        consentPurpose: 'record_conversation',
        registry: input.registry,
      });
    },
    generated,
    localRetrievalFailed: () => failed,
  };
}
