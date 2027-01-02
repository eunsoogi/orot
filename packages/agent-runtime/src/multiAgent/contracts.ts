export type { MultiAgentRunResult, ProviderStopObservation } from './workflowResult';
export type { MultiAgentResponderStreamEvent } from './responderStreamEvent';
import type { LocalActionRecoveryLifecycle } from './localActionRecoveryLifecycle';
import type { TaskContractBase } from './taskContractBase';
import type { EvidenceRestoration } from './evidenceRestoration';
import type { TaskResultValidator } from './taskResultValidation';
export type { TaskClarificationValue, TaskResultValidation } from './taskResultValidation';
import type { DeclaredResultToolsOption } from './declaredResultTools';
export type { MultiAgentPhase } from './actionContracts';
import type {
  JsonObject,
  JsonValue,
  LanguageModelMessage,
  LanguageModelProvider,
} from '@orot/model-runtime';
import type { BaseCheckpointSaver, BaseStore } from '@langchain/langgraph/web';
import type {
  AllowedEvidenceScope,
  EvidenceBatch,
  EvidenceSourceKind,
  ExecutionConsentPort,
  MultiAgentExecutionIdentity,
} from './evidenceContracts';
export type {
  AllowedEvidenceScope,
  ConsentDecision,
  EvidenceBatch,
  EvidenceCoverage,
  EvidenceItem,
  EvidenceNeed,
  EvidenceSearchOutcome,
  EvidenceReference,
  EvidenceSearchRequest,
  EvidenceSearchTool,
  EvidenceSourceKind,
  EvidenceLocalDays,
  EvidenceTimeRange,
  ExecutionConsentPort,
  ExternalMedicalQueryConsentDecision,
  ExternalMedicalQueryConsentPort,
  ExternalMedicalQueryConsentRequest,
  MultiAgentBudget,
  MultiAgentExecutionIdentity,
  OutboundProcessingRequest,
} from './evidenceContracts';
export { DEFAULT_MULTI_AGENT_BUDGET, MAX_MULTI_AGENT_BUDGET } from './evidenceContracts';
export interface TaskResponderInput {
  readonly request: string;
  readonly context?: JsonValue;
  readonly evidence: EvidenceBatch;
  readonly resultPartition?: {
    readonly sourceKind: EvidenceSourceKind;
    readonly index: number;
    readonly total: number;
  };
  readonly research?: {
    readonly canRequestEvidence: boolean;
    readonly allowedScope: AllowedEvidenceScope;
    readonly candidateTools: readonly Pick<
      import('./evidenceContracts').EvidenceSearchTool,
      'id' | 'sourceKind' | 'execution' | 'additionalModelCalls'
    >[];
    readonly remainingModelCalls: number | null;
    readonly remainingToolCalls: number | null;
    readonly remainingResearchCycles: number | null;
  };
}
export interface TaskResponderContract<TResult = JsonValue> extends TaskContractBase<TResult> {
  readonly taskType: string;
  readonly taskVersion: string;
  readonly systemPrompt: string;
  readonly resultSchema: JsonObject;
  scopedFinalizationMessages?(
    input: TaskResponderInput,
  ): readonly LanguageModelMessage[] | undefined;
  scopedFinalPartition?(input: TaskResponderInput):
    | {
        readonly ids: readonly string[];
        /** Exact authorized sources observed but not eligible for a result section. */
        readonly coverageOnlyIds?: readonly string[];
        mergeValues(values: readonly JsonValue[]): JsonValue;
      }
    | undefined;
  /** Compact guidance for the same validated typed final value, never a different parser. */
  scopedFinalSystemPrompt?(input: TaskResponderInput): string | undefined;
  structuredStagedSystemPrompt?(input: TaskResponderInput): string | undefined;
  createStagedFinalEvidenceProjection?(
    input: TaskResponderInput,
  ): import('./stagedFinalEvidenceProjection').StagedFinalEvidenceProjection | undefined;
  /** Generation guidance may bind opaque IDs to the current bounded batch; local validation remains authoritative. */
  readonly createResultSchema?: (input: TaskResponderInput, jsonPrompt?: true) => JsonObject;
  /** Projects only approved display text from partial structured JSON; omitted tasks never expose raw tokens. */
  projectStreamedText?(rawOutput: string, input: TaskResponderInput): string | undefined;
  projectStreamedLayout?(
    raw: string,
    input: TaskResponderInput,
  ): import('./responderStreamEvent').ConversationLayoutSkeleton | undefined;
  /** Allows bounded external truncation only; gaps, conflicts and local truncation still block. */
  readonly allowBoundedExternalEvidence?: boolean;
  /** Accepts ranked local hits only when coverage explicitly records a completed ranked search. */
  readonly allowRankedLocalEvidence?: boolean;
  /** A task may present an explicitly partial generated-artifact page without claiming exhaustion. */
  readonly allowPagedGeneratedArtifacts?: boolean;
  /** Accept cited results with coverage gaps; empty evidence and conflicts remain blocking. */
  readonly allowPartialEvidence?: boolean;
  /** Explicitly identify non-factual conversation/clarification values. Only uncited, locally
   * valid results may bypass evidence coverage; required source kinds remain mandatory. */
  isEvidenceIndependentResult?(value: JsonValue, input: TaskResponderInput): boolean;
  /** A task may validate a mixed result despite incomplete coverage; citations still bind normally. */
  acceptsIncompleteEvidence?(value: JsonValue, input: TaskResponderInput): boolean;
  /** Continue a non-native research cycle with incomplete results for task-specific final validation. */
  readonly allowIncompleteEvidenceResearch?: boolean;
  /** Opt-in: degrade a throwing optional external tool to a closed gap when valid evidence exists, or a settled provider failure during the initial search. */
  readonly allowOptionalExternalFallback?: boolean | ((toolId: string) => boolean);
  /** Opt-in: allow one recovery turn for an unoffered optional tool when valid evidence already exists. */
  readonly allowUnofferedToolRecovery?: boolean;
  /** Exhaustive tasks must cite every supplied item; ordinary answers cite only their selected evidence. */
  readonly requireAllEvidenceCitations?: boolean;
  readonly constrainCitationIds?: boolean;
  /** Native-tool tasks may require one lookup per eligible source kind. Completed empty searches count as attempts. */
  readonly requiredToolEvidenceKinds?: readonly EvidenceSourceKind[];
  /** Requires full current item content and IDs in createMessages. Receipts keep IDs, coverage and conflicts, omitting that content. */
  readonly nativeToolResultMode?: 'evidence_references';
  readonly compactPortableResultInstructions?: string;
  overflowPortableResultInstructions?(input: TaskResponderInput): string | undefined;
  readonly allowInitialPortableFinalization?: boolean;
  readonly stagedNativeAnalysis?: true;
  readonly closedNativeAnalysisScout?: true;
  readonly evidenceAwareNativeScout?: true;
  readonly preferBoundedNativeFinalization?: true;
  readonly retireStagedNativeCallback?: true;
  readonly proveStagedRepeatedRead?: (batch: EvidenceBatch) => string | undefined;
  readonly portableFinalEmbedsCitationIds?: true;
  readonly prepareStagedInitialLocalRead?: true;
  readonly preferStructuredStagedFinal?: true | 'final_and_correction';
  readonly finalResultPartition?: {
    readonly by: 'source_kind';
    mergeValues(values: readonly JsonValue[], input: TaskResponderInput): JsonValue;
  };
  createMessages(
    input: TaskResponderInput,
    phase?: 'native_scout',
  ): readonly LanguageModelMessage[];
  /** Supplies privacy-safe guidance for one regeneration after a specific local result validation failure. */
  correctionInstructionForInvalidResult?(reason: string): string | undefined;
  /** One correction for closed envelope-shape or citation-binding failures; shares the result-correction budget. */
  correctionInstructionForInvalidEnvelope?(reason: string): string | undefined;
  validateResult: TaskResultValidator<TResult, TaskResponderInput>;
}
export interface MultiAgentWorkflowOptions<TResult = JsonValue>
  extends EvidenceRestoration, LocalActionRecoveryLifecycle, DeclaredResultToolsOption {
  readonly execution: MultiAgentExecutionIdentity;
  readonly provider: LanguageModelProvider;
  readonly onCoverageDiagnostic?: import('./coverageDiagnostics').CoverageDiagnosticObserver;
  /** Marks the answer after a completed local lookup for the adapter. */
  readonly lookupAnswer?: true;
  /** An ordinary answer uses the conversation presentation and correction lifecycle. */
  readonly conversationReply?: true;
  /** Window declared by the selected model catalog for an ordinary reply. */
  readonly conversationWindowTokens?: number;
  readonly conversationHistorySizing?: import('./conversationHistorySizing').ConversationHistorySizingOwner;
  /** The reply is a report although its task also answers questions, see `isReportRun`. */
  readonly reportReply?: true;
  readonly onNativeToolDenial?: import('./nativeToolAdmissionDiagnostic').NativeToolDenialObserver;
  readonly onModelStage?: import('./modelStageDiagnostics').ModelStageObserver;
  /** Optional own-field presence only; never exposes decoded text or values. */
  readonly decodedPropertyProbe?: import('./taskResponseDecoding').DecodedPropertyProbe;
  readonly onAcceptedSearch?: import('./runtimeContext').AcceptedSearchObserver;
  readonly request: string;
  readonly photoInput?: import('./evidenceContracts').PhotoModelInput;
  readonly context?: JsonValue;
  /** Fixed text of the app session for every answer request, see `sessionContext`. */
  readonly sessionContext?: import('./sessionContext').SessionContextReader;
  readonly task: TaskResponderContract<TResult>;
  readonly initialEvidence: EvidenceBatch;
  /** Host-owned query stays in protected invocation context, never graph channels. */
  readonly initialSearch?: {
    readonly toolId: string;
    readonly input: JsonObject;
  };
  readonly actions?: readonly import('./actionContracts').LocalActionTool[];
  readonly confirmTerminalLocalAction?: import('./actionContracts').ConfirmTerminalLocalAction<TResult>;
  readonly requireLiveNativeLocalReadConsent?: true;
  readonly prepareOwnedNativeReadContinuation?: import('./ownedNativeReadContinuation').PrepareOwnedNativeReadContinuation;
  readonly tools: readonly import('./evidenceContracts').EvidenceSearchTool[];
  /** Optional canonical declaration order across bound tools and declared results. */
  readonly toolOrder?: readonly string[];
  /** Live Settings witnesses for already-offered external reads, never dispatch. */
  readonly refreshExternalToolOffers?: (
    ids: readonly string[],
    signal: AbortSignal,
  ) => Promise<ReadonlyMap<string, () => boolean>>;
  readonly consent: ExecutionConsentPort;
  /** Runs after the consent port answered about a request that leaves this device,
   * and throws when it must not be sent any more. `approved` is that request, or
   * undefined when a pause ended the question. */
  readonly confirmAfterConsent?: (
    evidence: EvidenceBatch,
    signal: AbortSignal,
    approved?: import('./evidenceContracts').OutboundProcessingRequest,
  ) => Promise<void>;
  readonly operationJournal?: import('./workflowOperationJournal').WorkflowOperationJournal;
  readonly journalVerifiedModelDecisions?: boolean; // Store only closed model replay decisions.
  readonly checkpointer?: BaseCheckpointSaver;
  readonly store?: BaseStore;
}
export type {
  MultiAgentCheckpointState,
  MultiAgentInvocation,
  MultiAgentProgressEvent,
} from './workflowInvocationContracts';
