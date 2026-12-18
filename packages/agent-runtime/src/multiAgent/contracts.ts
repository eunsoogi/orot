export type { MultiAgentRunResult, ProviderStopObservation } from './workflowResult';
import type { MultiAgentResponderStreamEvent } from './responderStreamEvent';
export type { MultiAgentResponderStreamEvent } from './responderStreamEvent';
import type { LocalActionRecoveryLifecycle } from './localActionRecoveryLifecycle';
import type { TaskContractBase } from './taskContractBase';
import type { EvidenceRestoration } from './evidenceRestoration';
import type { TaskResultValidator } from './taskResultValidation';
export type { TaskClarificationValue, TaskResultValidation } from './taskResultValidation';
import type { MultiAgentPhase } from './actionContracts';
export type { MultiAgentPhase } from './actionContracts';
import type {
  JsonObject,
  JsonValue,
  LanguageModelMessage,
  LanguageModelProvider,
  LanguageModelRequest,
} from '@orot/model-runtime';
import type { RunnableConfig } from '@langchain/core/runnables';
import type { BaseCheckpointSaver, BaseStore } from '@langchain/langgraph/web';
import type {
  AllowedEvidenceScope,
  EvidenceBatch,
  EvidenceNeed,
  EvidenceReference,
  EvidenceSourceKind,
  ExecutionConsentPort,
  MultiAgentBudget,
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
  /** Final source groups are separate generation units, not missing evidence or independent saved results. */
  readonly resultPartition?: {
    readonly sourceKind: EvidenceSourceKind;
    readonly index: number;
    readonly total: number;
  };
  /** Capacity to ask the bounded planner; candidates do not guarantee adapter scope support, results, or query consent. */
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
  /** Bounded feature scope after verified local lookup; an explicit model decision still closes research. */
  scopedFinalizationMessages?(
    input: TaskResponderInput,
  ): readonly LanguageModelMessage[] | undefined;
  /** Optional per-source selector groups after explicit readiness. No new evidence or model inference is allowed during merge. */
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
  /** A task may validate a mixed result despite incomplete coverage; citations still bind and revalidate normally. */
  acceptsIncompleteEvidence?(value: JsonValue, input: TaskResponderInput): boolean;
  /** Continue a non-native research cycle with incomplete results for task-specific final validation. */
  readonly allowIncompleteEvidenceResearch?: boolean;
  /** Exhaustive tasks must cite every supplied item; ordinary answers cite only their selected evidence. */
  readonly requireAllEvidenceCitations?: boolean;
  /** Opt in to current-ID enum guidance without forcing exhaustive citation counts. */
  readonly constrainCitationIds?: boolean;
  /** Native-tool tasks may require one lookup per eligible source kind. Completed empty searches count as attempts. */
  readonly requiredToolEvidenceKinds?: readonly EvidenceSourceKind[];
  /** Requires full current item content and IDs in createMessages. Receipts keep IDs, coverage and conflicts, omitting that content. */
  readonly nativeToolResultMode?: 'evidence_references';
  /** A narrow-window task may describe the same JSON result compactly, without sending a duplicate native schema. */
  readonly compactPortableResultInstructions?: string;
  /** Same validated result in prose instructions, only after the ordinary adjusted wire fails admission. */
  overflowPortableResultInstructions?(input: TaskResponderInput): string | undefined;
  /** Permit the existing local-read/decision stage before as well as after the first evidence search. */
  readonly allowInitialPortableFinalization?: boolean;
  /** Explicit fresh contract only; selectors and final responses are separate protected calls. */
  readonly stagedNativeAnalysis?: true;
  /** The verified closed evidence view already lists every citation ID next to its fact. */
  readonly portableFinalEmbedsCitationIds?: true;
  /** Versioned task presentation only; offers and admission still use the original tool. */
  readonly nativeToolDescriptions?: Readonly<Partial<Record<string, string>>>;
  /** Opt in only for results whose source groups can be merged without another model synthesis.
   * Every group and the merged value pass normal citation/task validation; partial values stay ephemeral. */
  readonly finalResultPartition?: {
    readonly by: 'source_kind';
    mergeValues(values: readonly JsonValue[], input: TaskResponderInput): JsonValue;
  };
  createMessages(input: TaskResponderInput): readonly LanguageModelMessage[];
  /** Supplies privacy-safe guidance for one regeneration after a specific local result validation failure. */
  correctionInstructionForInvalidResult?(reason: string): string | undefined;
  /** When a bound local result failed the task presentation contract, rebuild from its evidence instead of echoing the bad example. */
  omitRejectedResponseForInvalidResult?(reason: string): boolean;
  /** One correction for closed envelope-shape or citation-binding failures; shares the result-correction budget. */
  correctionInstructionForInvalidEnvelope?(reason: string): string | undefined;
  validateResult: TaskResultValidator<TResult, TaskResponderInput>;
}
export interface MultiAgentWorkflowOptions<TResult = JsonValue>
  extends EvidenceRestoration, LocalActionRecoveryLifecycle {
  readonly execution: MultiAgentExecutionIdentity;
  readonly provider: LanguageModelProvider;
  /** Optional closed codes and content-free timings; excluded from task and checkpoint identity. */
  readonly onCoverageDiagnostic?: import('./coverageDiagnostics').CoverageDiagnosticObserver;
  readonly watchLookupAnswer?: true;
  readonly onNativeToolDenial?: import('./nativeToolAdmissionDiagnostic').NativeToolDenialObserver;
  readonly onModelStage?: import('./modelStageDiagnostics').ModelStageObserver;
  /** Optional own-field presence only; never exposes decoded text or values. */
  readonly decodedPropertyProbe?: import('./taskResponseDecoding').DecodedPropertyProbe;
  readonly onAcceptedSearch?: import('./runtimeContext').AcceptedSearchObserver;
  readonly request: string;
  readonly photoInput?: import('./evidenceContracts').PhotoModelInput;
  readonly context?: JsonValue;
  readonly task: TaskResponderContract<TResult>;
  readonly initialEvidence: EvidenceBatch;
  /** Host-owned query stays in protected invocation context, never graph channels. */
  readonly initialSearch?: { readonly toolId: string; readonly input: JsonObject };
  readonly actions?: readonly import('./actionContracts').LocalActionTool[];
  readonly confirmTerminalLocalAction?: import('./actionContracts').ConfirmTerminalLocalAction<TResult>;
  readonly tools: readonly import('./evidenceContracts').EvidenceSearchTool[];
  /** Live Settings witnesses for already-offered external reads, never dispatch. */
  readonly refreshExternalToolOffers?: (
    ids: readonly string[],
    signal: AbortSignal,
  ) => Promise<ReadonlyMap<string, () => boolean>>;
  readonly consent: ExecutionConsentPort;
  readonly revalidateEvidence: (
    references: readonly EvidenceReference[],
    signal: AbortSignal,
  ) => Promise<boolean>;
  readonly operationJournal?: import('./workflowOperationJournal').WorkflowOperationJournal;
  readonly journalVerifiedModelDecisions?: boolean; // Store only closed model replay decisions.
  readonly checkpointer?: BaseCheckpointSaver;
  readonly store?: BaseStore;
}
// This is the only domain state LangGraph may persist; prompts and record text stay outside it.
export interface MultiAgentCheckpointState {
  readonly actionContract?: string;
  readonly committedAction?: boolean;
  readonly committedActionReceipts?: readonly import('./committedActionReceipt').CommittedActionReceipt[];
  readonly operationRunId: string;
  readonly providerId: string;
  readonly modelId: string;
  readonly allowedScope: AllowedEvidenceScope;
  readonly budget: MultiAgentBudget;
  readonly phase: MultiAgentPhase;
  readonly modelCalls: number;
  readonly toolCalls: number;
  readonly researchCycles: number;
  readonly evidenceReferences: readonly EvidenceReference[];
  readonly evidenceNeed?: EvidenceNeed;
  readonly selectedToolId?: string;
  readonly pendingOperation?: {
    readonly kind: 'model' | 'tool';
    readonly operationKey: string;
  };
  readonly initialSearchStatus?:
    'pending' | 'success' | 'empty' | 'unavailable' | 'consent_required';
  readonly awaitingAuthorization?: string;
  readonly terminal: boolean;
}
export interface MultiAgentInvocation {
  readonly config?: RunnableConfig;
  readonly resumeFrom?: MultiAgentCheckpointState;
  readonly onApprovalWait?: (waiting: boolean, kind?: 'checkpoint-only') => void;
  readonly onModelApprovalWait?: (waiting: boolean) => 'checkpoint-only' | void;
  readonly pause?: import('./workflowPause').MultiAgentPauseController;
  readonly signal?: AbortSignal;
  readonly onProgress?: (event: MultiAgentProgressEvent) => void;
  /** Content-free actual tool lifecycle, excluding reasoning and unrestricted payloads. */
  readonly onToolEvent?: (event: import('./toolEvents').ConversationToolEvent) => void;
  readonly onReviewedInitialToolOpening?: import('./responderStreamEvent').ReviewedInitialToolOpeningObserver;
  readonly onTaskStreamEvent?: (event: MultiAgentResponderStreamEvent) => void;
  /** Local preparation observes the exact provider request; it must not export its private content. */
  readonly beforeTaskStream?: (
    input: { readonly request: LanguageModelRequest; readonly evidence: EvidenceBatch },
    signal: AbortSignal,
  ) => Promise<void>;
  /** Fence an earlier preview before a new tool input is dispatched. */
  readonly beforeTaskInputChange?: (signal: AbortSignal) => Promise<void>;
}
export type MultiAgentProgressEvent =
  | {
      readonly type: 'model_started';
      readonly phase: 'task_response' | 'evidence_research' | 'revised_response';
    }
  | {
      readonly type: 'evidence_search';
      readonly status: 'started' | 'completed' | 'failed' | 'cancelled';
      readonly sourceKind: import('./evidenceContracts').EvidenceSourceKind;
    };
