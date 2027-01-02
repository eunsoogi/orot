import type { JsonObject, ProviderErrorCode } from '@orot/model-runtime';
import { markAcceptedInitialConsultedRead } from './ownedInitialConsultedRead';
import { projectConversationToolEvent } from './toolEvents';
import type {
  EvidenceBatch,
  EvidenceReference,
  MultiAgentProgressEvent,
  MultiAgentResponderStreamEvent,
  MultiAgentWorkflowOptions,
  MultiAgentInvocation,
  ProviderStopObservation,
} from './contracts';

export type FailureStatus =
  | 'needs_clarification'
  | 'unavailable'
  | 'invalid_output'
  | 'budget_exceeded'
  | 'consent_required'
  | 'stale_evidence';

export type PrivateOutcome<TResult> =
  | { readonly status: 'result'; readonly value: TResult; readonly citations: EvidenceReference[] }
  | {
      readonly status: 'needs_clarification';
      readonly reason: string;
      readonly message?: string;
      readonly providerErrorCode?: ProviderErrorCode;
      readonly coverage?: EvidenceBatch['coverage'];
    }
  | {
      readonly status: Exclude<FailureStatus, 'needs_clarification'>;
      readonly reason: string;
      readonly providerErrorCode?: ProviderErrorCode;
      /** A provider emitted text before failing; no partial content is retained. */
      readonly partialStream?: true;
      readonly coverage?: EvidenceBatch['coverage'];
    }
  | { readonly status: 'cancelled'; readonly providerStop: ProviderStopObservation };

export interface RuntimeContext<TResult> {
  readonly onApprovalWait?: MultiAgentInvocation['onApprovalWait'];
  readonly onModelApprovalWait?: MultiAgentInvocation['onModelApprovalWait'];
  readonly pause?: import('./workflowPause').MultiAgentPauseController;
  /** Auxiliary classification is journaled and consented, but must not consume task steering. */
  readonly modelCallPurpose?: 'preview_review';
  /** A responder reserves one successor from its existing budget, never a fresh turn budget. */
  midTurnSteeringBudget?: { available: boolean; used: boolean };
  activeModelOperation?: { readonly operationKey: string; callIndex: number };
  pausedCheckpoint?: import('./contracts').MultiAgentCheckpointState;
  readonly options: MultiAgentWorkflowOptions<TResult>;
  readonly publication?: import('./workflowResultPublication').WorkflowResultPublication<TResult>;
  readonly signal: AbortSignal;
  readonly timedOut: () => boolean;
  readonly onProgress?: (event: MultiAgentProgressEvent) => void;
  activeToolEvent?: import('./toolEvents').ConversationToolEvent;
  readonly onToolEvent?: (event: import('./toolEvents').ConversationToolEvent) => void;
  readonly onReviewedInitialToolOpening?: MultiAgentInvocation['onReviewedInitialToolOpening'];
  readonly onTaskStreamEvent?: (event: MultiAgentResponderStreamEvent) => void;
  readonly beforeTaskStream?: MultiAgentInvocation['beforeTaskStream'];
  readonly beforeTaskInputChange?: MultiAgentInvocation['beforeTaskInputChange'];
  currentEvidence: EvidenceBatch;
  /** Keeps the active source category so stop/cancel can close an in-flight search safely. */
  activeEvidenceSearchSourceKind?: Extract<
    MultiAgentProgressEvent,
    { readonly type: 'evidence_search' }
  >['sourceKind'];
  researchInput?: JsonObject;
  nativeToolMessages?: import('./nativeTools').NativeToolMessages;
  pendingNativeToolCallId?: string;
  /** The declared results this turn already returned. */
  declaredResults?: import('./declaredResultTurn').DeclaredResultTurn;
  nativeLocalReadAuthority?: import('./nativeLocalReadAuthority').NativeLocalReadAuthority;
  retiredNativeToolCallIds?: Set<string>;
  /** Current-run marker for the last checked tool observation, without content. */
  lastCheckedNativeObservation?: string;
  checkedNativeObservations?: Set<string>;
  finalizeAfterUnchangedRead?: true;
  /** A checked read observation accepted by this conversation run. */
  completedConversationRead?: string;
  /** This turn selected its final answer without tool declarations. */
  finalizeForConversationSize?: true;
  activeConversationTask?: import('./conversationHistorySizing').ActiveConversationTask;
  /** Only while the first answer-first responder request is active. */
  initialAnswerFirstOffer?: true;
  selectedConversationContext?: import('@orot/model-runtime').JsonValue;
  /** Allows at most one recovery turn when an unoffered optional tool is requested with valid evidence. */
  unofferedToolRecovered?: true;
  nativeArgumentCorrectionUsed?: boolean;
  /** Completed reads when the last argument correction was sent. */
  nativeArgumentCorrectionReads?: number;
  /** A scope-locked lookup cannot consume a queued change to the user's task. */
  readonly correctingNativeRead?: true;
  /** One answer gets at most one extra request, for a cut reply or a correction. A report
   * sets this only for a cut reply: its corrections follow the report's own rules. */
  extraReplyRequestUsed?: boolean;
  /** Set only while the request of a cut reply is sent again. */
  repeatingReply?: true;
  outcome?: PrivateOutcome<TResult>;
  terminalPublicationGrant?: import('./modelAuthorization').ModelAuthorizationGrant;
  /** Ephemeral task correction guidance; it is never written to graph checkpoints. */
  responseCorrectionInstruction?: string;
  responseCorrectionOmitRejectedResponse?: true;
  /** Rejections already corrected in this answer; present only while corrections can run. */
  correctedRejections?: Set<string>;
}

/** Progress observers are optional UI affordances and cannot alter workflow success or failure. */
export function reportProgress<TResult>(
  context: RuntimeContext<TResult>,
  event: MultiAgentProgressEvent,
): void {
  if (event.type === 'evidence_search') {
    if (event.status === 'started') {
      context.activeEvidenceSearchSourceKind = event.sourceKind;
    } else if (context.activeEvidenceSearchSourceKind === event.sourceKind) {
      context.activeEvidenceSearchSourceKind = undefined;
    }
  }
  try {
    context.onProgress?.(event);
  } catch {
    // A screen observer cannot interrupt provider, consent, or evidence work.
  }
}

/** Only task-approved display text leaves the structured responder boundary. */
export function reportTaskStreamEvent<TResult>(
  context: RuntimeContext<TResult>,
  event: MultiAgentResponderStreamEvent,
): void {
  try {
    context.onTaskStreamEvent?.(event);
  } catch {
    // A display projection cannot turn a valid model response into a workflow failure.
  }
}

export function stop<TResult>(
  context: RuntimeContext<TResult>,
  reason: string,
  status: FailureStatus = 'needs_clarification',
): void {
  context.outcome = { status, reason };
  finishActiveEvidenceSearch(context, 'failed');
  finishToolEvent(context, 'failed');
}

export function canceled<TResult>(
  context: RuntimeContext<TResult>,
  providerStop: ProviderStopObservation = 'not_started',
): void {
  if (context.outcome?.status === 'cancelled') return;
  const timedOut = context.timedOut();
  context.outcome = timedOut
    ? { status: 'budget_exceeded', reason: 'The run exceeded its time limit.' }
    : { status: 'cancelled', providerStop };
  finishActiveEvidenceSearch(context, timedOut ? 'failed' : 'cancelled');
  finishToolEvent(context, timedOut ? 'failed' : 'cancelled');
}

/** Search nodes report success directly; this closes only an active search on an early exit. */
function finishActiveEvidenceSearch<TResult>(
  context: RuntimeContext<TResult>,
  status: 'failed' | 'cancelled',
): void {
  const sourceKind = context.activeEvidenceSearchSourceKind;
  if (!sourceKind) return;
  reportProgress(context, { type: 'evidence_search', status, sourceKind });
}

export function completeState() {
  return { phase: 'complete' as const, pendingOperation: undefined, terminal: true };
}

export function operationKey(kind: 'model' | 'tool', number: number): string {
  return `${kind}-${number}`;
}

export type AcceptedSearchObserver = (
  identity: Readonly<
    Pick<import('./toolEvents').ConversationToolEvent, 'operationRunId' | 'callId'>
  >,
) => void;

/** Called only after the combined search result passes the current evidence fence. */
export function reportAcceptedSearch<TResult>(
  context: RuntimeContext<TResult>,
  batch?: EvidenceBatch,
) {
  const event = context.activeToolEvent;
  if (!event || context.signal.aborted) return;
  if (batch) markAcceptedInitialConsultedRead(context, batch);
  try {
    context.options.onAcceptedSearch?.({
      operationRunId: event.operationRunId,
      callId: event.callId,
    });
  } catch {
    // An observer's failure must not change evidence or workflow outcome.
  }
}

/** Close exactly the active call, omitting private error detail and output. */
export function finishToolEvent<TResult>(
  context: RuntimeContext<TResult>,
  status: 'completed' | 'failed' | 'cancelled',
  sources: readonly import('./toolEvents').ToolSourceReference[] = [],
) {
  const event = context.activeToolEvent;
  if (!event) return;
  context.activeToolEvent = undefined;
  emitToolEvent(context, {
    ...event,
    status,
    sources,
    ...(status === 'completed' ? { resultSummary: { referenceCount: sources.length } } : {}),
  });
}

/** Display observers cannot change provider, consent or search success. */
export function emitToolEvent<TResult>(
  context: RuntimeContext<TResult>,
  event: import('./toolEvents').ConversationToolEvent,
) {
  const safe = projectConversationToolEvent(event);
  if (!safe) return;
  try {
    context.onToolEvent?.(safe);
  } catch {
    /* Execution remains independent of presentation. */
  }
}
