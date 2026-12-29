import type { JsonObject, JsonValue, LanguageModelRequest } from '@orot/model-runtime';
import type { BaseStore } from '@langchain/langgraph/web';
import type { EvidenceLocalDays, EvidenceTimeRange } from './evidencePeriod';

export type { EvidenceLocalDays, EvidenceTimeRange } from './evidencePeriod';

export type EvidenceSourceKind =
  'personal_record' | 'reviewed_memory' | 'generated_artifact' | 'external_medical';
export type EvidenceNeed = 'missing_coverage' | 'verify_conflict' | 'confirm_value' | 'other';

export interface AllowedEvidenceScope {
  readonly sourceKinds: readonly EvidenceSourceKind[];
  readonly sourceIds?: readonly string[];
  readonly timeRange?: EvidenceTimeRange;
  /** Lets a record with a date and no time stand in `timeRange` by its date. */
  readonly localDays?: EvidenceLocalDays;
}

export interface EvidenceReference {
  readonly sourceKind: EvidenceSourceKind;
  readonly sourceId: string;
  readonly sourceRevision: string;
  readonly evidenceId: string;
  readonly evidenceRevision: string;
  readonly locator: JsonValue;
  readonly effectiveTime: string | null;
  /** `YYYY-MM-DD` of a record whose time is unknown. Its time stays null. */
  readonly effectiveDate?: string;
  readonly unit?: string;
  readonly reviewState: 'reviewed' | 'unreviewed' | 'unknown';
}

// Evidence content remains in the active run while checkpoints retain only its reference.
export interface EvidenceItem extends EvidenceReference {
  readonly content: string;
}

export interface EvidenceCoverage {
  readonly sourceKind: EvidenceSourceKind;
  readonly searchedSourceIds: readonly string[];
  readonly requestedTimeRange?: EvidenceTimeRange;
  readonly coveredTimeRange?: EvidenceTimeRange;
  readonly gaps: readonly string[];
  readonly truncated: boolean;
  /** A completed search selected ranked hits; this never certifies a complete medical history. */
  readonly selectionMethod?: 'ranked_retrieval' | 'paged_retrieval';
  /** Opaque continuation is meaningful only for the tool that issued it. */
  readonly nextCursor?: string;
  readonly resultLimit: number;
  readonly returnedCount: number;
  /**
   * A read-only local source could not be read in this turn: its read failed or
   * its view was not available. It returned nothing and never proves absence.
   * Unlike other gaps it does not block an answer from the remaining current
   * evidence; the marker and its gap stay visible to the model and tool events
   * so the failure is not hidden.
   */
  readonly unavailable?: true;
  /** App-owned limits of a usable read, such as rows left out as unsafe. They
   * never block an answer, but the model and the user are both told. */
  readonly limitations?: readonly string[];
  /**
   * The reader compared this result with its earlier reads in the same run and found
   * nothing new, although the item is a new receipt. Examples are the same statistics
   * for another period and a web search that returned only known links. App-owned
   * reports use it to decide whether another read moves the report forward.
   */
  readonly noNewFindings?: true;
}

export interface EvidenceBatch {
  /** Checked local selection metadata, never a citation or persisted evidence. */
  readonly readMetadata?: JsonObject;
  readonly items: readonly EvidenceItem[];
  readonly coverage: readonly EvidenceCoverage[];
  readonly conflicts: readonly string[];
}

export interface MultiAgentBudget {
  /** Host-selected policy: no artificial execution/result ceilings. Numeric fields remain legacy batching hints. */
  readonly executionLimits?: 'unbounded';
  readonly maxModelCalls: number;
  readonly maxToolCalls: number;
  readonly maxResearchCycles: number;
  readonly maxPayloadBytes: number;
  /** For finite callers, omitted uses maxPayloadBytes and null removes the aggregate request cap.
   * Unbounded execution never overrides the provider's own physical limits. */
  readonly maxModelRequestBytes?: number | null;
  /** Host-only context admission independent of elapsed time and call-count policy. */
  readonly contextProfile?: 'analysis_8k';
  readonly contextWindowTokens?: number;
  /** The selected local transport positively proved it counts before model invocation. */
  readonly nativeContextAdmission?: true;
  readonly maxOutputTokens: number;
  /** null disables elapsed time cancellation; unbounded execution also disables it. */
  readonly timeoutMs: number | null;
  /** Per-search page size; finite legacy callers also use this as the accumulated count cap. */
  readonly maxEvidenceItems: number;
  /** Null admits all bounded source batches without an additional total-count ceiling. */
  readonly maxAccumulatedEvidenceItems?: null;
}

export const DEFAULT_MULTI_AGENT_BUDGET = {
  maxModelCalls: 3,
  // A second bounded search can refine an empty result without preloading other sources.
  maxToolCalls: 2,
  maxResearchCycles: 1,
  maxPayloadBytes: 64 * 1024,
  maxOutputTokens: 768,
  timeoutMs: 45_000,
  maxEvidenceItems: 8,
} satisfies MultiAgentBudget;

export const MAX_MULTI_AGENT_BUDGET = {
  // Artifact-enabled workflows may inspect a retained result and its source in addition to required searches.
  maxModelCalls: 8,
  maxToolCalls: 4,
  maxResearchCycles: 1,
  maxPayloadBytes: 64 * 1024,
  maxOutputTokens: 1024,
  // This ceiling applies to finite deadlines; interactive callers may explicitly choose null.
  timeoutMs: 90_000,
  maxEvidenceItems: 8,
} satisfies MultiAgentBudget;

export interface MultiAgentExecutionIdentity {
  readonly operationRunId: string;
  readonly providerId: string;
  readonly modelId: string;
  readonly recipient: string;
  readonly remoteProcessing: boolean;
  /** Trusted caller declares the reusable purpose/data boundary; record values and batch IDs are not permissions. */
  readonly consentScope?: {
    readonly purpose: string;
    readonly dataCategories: readonly string[];
    readonly policyVersion: string;
  };
  readonly allowedScope: AllowedEvidenceScope;
  readonly budget: MultiAgentBudget;
}

export interface OutboundProcessingRequest {
  readonly operationRunId: string;
  readonly providerId: string;
  readonly modelId: string;
  readonly recipient: string;
  readonly remoteProcessing: boolean;
  readonly consentScope?: MultiAgentExecutionIdentity['consentScope'];
  readonly allowedScope: AllowedEvidenceScope;
  readonly payload: LanguageModelRequest;
  readonly signal: AbortSignal;
}

export type ConsentDecision = 'authorized' | 'renewal_required';

export interface ExecutionConsentPort {
  authorize(request: OutboundProcessingRequest): Promise<ConsentDecision>;
  /** Optional live settings/credential fence. Check the SAME approved request at dispatch,
   * synchronously, after every intervening await. Legacy per-call ports may omit it. */
  isAuthorizationCurrent?(request: OutboundProcessingRequest): boolean;
  /** Invocation-local cancellation subscription; unsubscribe when provider work ends. */
  subscribeAuthorizationInvalidation?(
    request: OutboundProcessingRequest,
    invalidated: () => void,
  ): () => void;
}

/** Explicit photo approval covers the exact model payload, including on-device processing. */
export interface PhotoModelInput {
  readonly evidenceIds: readonly string[];
  readonly consent: ExecutionConsentPort;
}

export type EvidenceSearchOutcome = EvidenceBatch | { readonly status: 'consent_required' };

export interface ExternalMedicalQueryConsentRequest {
  readonly operationRunId: string;
  readonly operationKey: string;
  readonly sourceId: 'europe-pmc';
  readonly query: string;
  readonly signal: AbortSignal;
}

export type ExternalMedicalQueryConsentDecision = 'authorized' | 'denied';

// Query consent is separate from model-payload consent because this port crosses the network itself.
export interface ExternalMedicalQueryConsentPort {
  isAuthorizationCurrent?(request: ExternalMedicalQueryConsentRequest): boolean;
  subscribeAuthorizationInvalidation?(
    request: ExternalMedicalQueryConsentRequest,
    listener: () => void,
  ): () => void;
  authorize(
    request: ExternalMedicalQueryConsentRequest,
  ): Promise<ExternalMedicalQueryConsentDecision>;
}

export interface EvidenceSearchRequest {
  readonly executionLimits?: 'unbounded';
  readonly operationRunId: string;
  readonly operationKey: string;
  readonly input: JsonObject;
  readonly allowedScope: AllowedEvidenceScope;
  readonly resultLimit: number;
  readonly maxPayloadBytes: number;
  readonly signal: AbortSignal;
}

/** Host-only graph capabilities supplied to a domain search, never model arguments. */
export interface EvidenceSearchRuntime {
  readonly store?: BaseStore;
}

export type PreparedEvidenceSearch =
  | { readonly status: 'authorized'; dispatch(): Promise<EvidenceSearchOutcome> }
  | { readonly status: 'consent_required' };

export interface EvidenceSearchTool {
  prepareAuthorizedSearch?(
    request: EvidenceSearchRequest,
    runtime?: EvidenceSearchRuntime,
  ): Promise<PreparedEvidenceSearch>;
  readonly id: string;
  readonly sourceKind: EvidenceSourceKind;
  readonly execution: 'local_read_only' | 'external_read_only';
  /** Invocation-local availability of a concrete, owned read; never a model quota. */
  isAvailable?(): boolean;
  /** Host-only classification for a saved permission check that cannot ask a person. */
  readonly approvalWait?: 'checkpoint-only';
  /** Reserve one delegated provider request for a trusted external adapter in the parent budget before dispatch. */
  readonly additionalModelCalls?: 1;
  readonly description: string;
  readonly inputSchema: JsonObject;
  /** Validate only already-parsed canonical dispatch input; never expose this schema to a provider. */
  readonly normalizedInputSchema?: JsonObject;
  /** Preserve an authored integer minimum only on a compatible native tool adapter. */
  readonly nativeToolIntegerMinimum?: true;
  /** Optional native generation shape. The original or normalized domain schema validates canonical dispatch. */
  readonly nativeToolInputSchema?: JsonObject;
  /** A read-only schema may get one correction, gated by validated domain input matching the rejected scope.
   * `guidance` exposes only app-owned scope values to the model, never rejected text. */
  nativeArgumentCorrection?(
    rejected: unknown,
  ): (((parsed: JsonObject) => boolean) & { readonly guidance?: string }) | undefined;
  parseInput(value: unknown): JsonObject | undefined;
  search(
    request: EvidenceSearchRequest,
    runtime?: EvidenceSearchRuntime,
  ): Promise<EvidenceSearchOutcome>;
}
