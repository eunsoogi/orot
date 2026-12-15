import { conversationToolIds } from './conversationToolDeclarations';
import {
  withOverviewDailyReportView,
  type OverviewDailyReportLookup,
  type CaptureOverviewDailyReportProtection,
} from './overviewDailyReportView';
import { withOverviewHealthSummaryView } from './overviewHealthSummaryView';
import { withOverviewPossibilityView } from './overviewPossibilityView';
import { withOverviewStepView } from './overviewStepView';
import { withNextAppointmentView } from './nextAppointmentView';
import { withPreparedVisitView } from './preparedVisitView';
import { type ConversationEvidenceTool } from './conversationToolContribution';
import { offerConversationTools } from './conversationToolOffer';
import {
  conversationReadTargets,
  describeConversationToolRequest,
} from './conversationToolRequest';
import {
  conversationTypedReadContribution,
  type ConversationToolPreparationOwner,
} from './conversationTypedReadContribution';
import type { requireSelectedAi } from '../aiFeatures/integration/provider';
import type {
  ConversationToolContext,
  ProtectedConversationToolRead,
} from './conversationToolContext';
import type { AiFeatureLocalData } from '../aiFeatures/integration/localData';
import type { LocalEvidenceReferenceRegistry } from '../aiFeatures/integration/evidenceRegistry';
import type { createResearchInputTracker } from '../aiFeatures/integration/researchInputTracker';
import { conversationGeneratedTools } from '../aiFeatures/integration/conversationGeneratedTools';
import { observeLocalSearchFailures } from '../aiFeatures/integration/observeLocalSearchFailures';
import type { EvidenceSearchTool } from '@orot/agent-runtime';
import {
  bindFeatureEvidenceRevalidation,
  executionOptions,
  toolsFor,
} from '../aiFeatures/integration/featureServiceExecution';

/** This tool asks for an exact user reply without opening storage or returning metadata. */
const recordingClarificationTool: EvidenceSearchTool = {
  id: conversationToolIds.recordingTranscript,
  description:
    'When the user explicitly asks to read a saved recording transcript, use this tool to ask which recording they mean. Do not use for unrelated health records.',
  sourceKind: 'personal_record',
  execution: 'local_read_only',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  parseInput: value =>
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length === 0
      ? {}
      : undefined,
  search: async () => ({ status: 'recording_selector_required' }),
};

/** A failed local retrieval remains distinguishable from an empty source set. */
export function createConversationToolBundle(input: {
  readonly data: AiFeatureLocalData;
  readonly registry: LocalEvidenceReferenceRegistry;
  readonly observer?: ConversationToolContext;
  readonly researchInputs: ReturnType<typeof createResearchInputTracker>;
  readonly externalTools?: readonly ConversationEvidenceTool[];
  readonly publicSearchSucceeded: boolean;
  readonly literatureOnly?: boolean;
  readonly preparationOwner?: ConversationToolPreparationOwner;
  readonly selected?: ReturnType<typeof requireSelectedAi>;
  readonly protectedDataAvailable?: ProtectedConversationToolRead;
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
  // The consent-checked search snapshot of this turn: which recipients its
  // consent covers for this request. A failed first public lookup, or a
  // literature-only request, leaves the other recipients uncovered.
  const eligibleExternal = input.literatureOnly
    ? external.filter(tool => tool.explicitRoute === 'medical-literature')
    : input.publicSearchSucceeded || !external.some(tool => tool.initialLookup)
      ? external
      : [];
  // The shared builder decides every declared tool this bundle may offer.
  // The save pass uses the same recipient snapshot, including the
  // literature-only restriction. It cannot infer a grant from the observer.
  const readFacts = {
    readTargets: conversationReadTargets(input.data),
    literatureOnly: input.literatureOnly,
    searchConsent: eligibleExternal.map(tool => tool.id),
  };
  const offer = offerConversationTools(
    describeConversationToolRequest({
      observer: input.observer,
      selected: input.selected,
      ...readFacts,
    }),
  );
  const typed = offer.offers(conversationToolIds.heartRate)
    ? conversationTypedReadContribution(input)
    : undefined;
  const receipt = input.observer?.preparedVisitReceipt;
  const summary = input.observer?.overviewSummaryReceipt;
  const possibility = input.observer?.possibilityReceipt;
  const turn = input.preparationOwner;
  const tools = offer.select([
    ...observeLocalSearchFailures(
      input.researchInputs.wrap([
        ...toolsFor(undefined, input.data, input.registry, 6, true, 'rag').map(
          tool =>
            turn &&
            input.observer?.inputOrigin === 'composer' &&
            !input.observer.expectedVoiceSelection &&
            !input.observer.photoInput
              ? withOverviewStepView(
                  withNextAppointmentView(
                    tool,
                    input.data,
                    input.registry,
                    turn,
                    () =>
                      input.observer?.expectedConversationModel?.isCurrent?.() !==
                      false,
                    input.observer?.overviewVisitSelection,
                  ),
                  input.data,
                  input.registry,
                  turn,
                  () =>
                    input.observer?.expectedConversationModel?.isCurrent?.() !==
                    false,
                )
              : tool,
        ),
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
            current: () => !turn.signal.aborted && modelCurrent(),
          };
          const prepared = receipt
            ? withPreparedVisitView(tool, { ...common, receipt })
            : tool;
          const withSummary = summary
            ? withOverviewHealthSummaryView(prepared, {
                ...common,
                receipt: summary,
              })
            : prepared;
          // These views extend one canonical conversation-artifact schema.
          const withPossibility = possibility
            ? withOverviewPossibilityView(withSummary, {
                ...common,
                receipt: possibility,
              })
            : withSummary;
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
        ...(typed ? [typed.tool] : []),
        ...(offer.offers(conversationToolIds.recordingTranscript)
          ? [recordingClarificationTool]
          : []),
      ]),
      () => {
        failed = true;
      },
    ),
    ...(typed ? eligibleExternal.map(typed.protectExternal) : eligibleExternal),
  ]);
  const toolExecution = { tools, typedHeartRateDispatch: typed?.dispatch };
  return {
    tools,
    readFacts,
    bindRevalidation() {
      return bindFeatureEvidenceRevalidation({
        registry: input.registry,
        typedHeartRateDispatch: typed?.dispatch,
      });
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
        ...toolExecution,
        consentPurpose: 'record_conversation',
        registry: input.registry,
      });
    },
    generated,
    localRetrievalFailed: () => failed,
  };
}
