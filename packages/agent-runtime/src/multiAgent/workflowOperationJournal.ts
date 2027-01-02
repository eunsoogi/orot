import type { LanguageModelRequest } from '@orot/model-runtime';
import type { EvidenceReference } from './evidenceContracts';

/** Exact private input and results belong only in the caller's protected store, not graph channels. */
export interface WorkflowOperationIdentity {
  /** Internal read-only classifier only; never a tool or task execution exemption. */
  readonly purpose?: 'preview_review';
  readonly operationId: string;
  readonly input: string;
  readonly evidenceReferences: readonly EvidenceReference[];
}

export type WorkflowOperationRecord =
  | { readonly status: 'ready'; readonly revision: number }
  | { readonly status: 'pending' }
  | { readonly status: 'closed_unknown' }
  | { readonly status: 'completed'; readonly result: string }
  | { readonly status: 'invalidated' };

/**
 * A request-scoped journal. Implementations fence every operation with current request/session
 * identity and source revisions. Pending work is never taken over: its remote outcome is unknown.
 * Authorization decisions are deliberately absent and must not be stored with these records.
 */
export type WorkflowSteeringAppliedReceipt = Readonly<{ id: string; readAt: string }>;

export interface WorkflowSteeringStore {
  /** A receipt is sent only after a verified live application is committed in this store. */
  subscribe?(listener: (receipt?: WorkflowSteeringAppliedReceipt) => Promise<void>): () => void;
  enqueue(id: string, text: string): Promise<boolean>;
  /** In the owning queue, atomically detect pending input or close admission for this answer. */
  pendingAtFinalBoundary?(): Promise<boolean>;
  /** Persist an at-most-once live submission before sending; uncertainty must not replay it. */
  beginLive?(operationId: string, id: string): Promise<boolean>;
  settleLive?(
    operationId: string,
    id: string,
    status: 'accepted' | 'applied' | 'pending' | 'failed',
  ): Promise<boolean>;
  list(): Promise<
    readonly {
      readonly id: string;
      readonly text: string;
      readonly sequence: number;
      readonly status: 'queued' | 'prepared' | 'applied' | 'not_applied' | 'delivery_pending';
    }[]
  >;
  /** `evidence` is what the request was built from, checked again before it is saved. */
  bind(
    operationId: string,
    request: LanguageModelRequest,
    evidence?: readonly EvidenceReference[],
  ): Promise<LanguageModelRequest | undefined>;
  /** Reframe only the exact already bound but undispatched input after measured
   * history compaction. The delivered steering suffix cannot change. */
  reframePrepared?(
    operationId: string,
    beforeBase: LanguageModelRequest,
    beforePayload: LanguageModelRequest,
    afterBase: LanguageModelRequest,
    afterPayload: LanguageModelRequest,
    evidence: readonly EvidenceReference[],
  ): Promise<boolean>;
  acknowledge(operationId: string): Promise<boolean>;
}

/** A live-only result belongs to the original running graph and cannot support a saved resume. */
export type WorkflowOperationSettlement = 'durable' | 'live-only' | 'denied';
type Completion = WorkflowOperationIdentity & { readonly claim: string; readonly result: string };

export interface WorkflowOperationJournal {
  /** A scoped owner may lose durable recoverability without losing its current live result. */
  refreshRecovery?(): Promise<boolean>;
  /** Release original process-only scope receipts when this graph ends. */
  disposeLiveScope?(): Promise<void>;
  settle?(identity: Completion): Promise<WorkflowOperationSettlement>;
  readonly steering?: WorkflowSteeringStore;
  loadPrepared?(operationId: string): Promise<WorkflowOperationIdentity | undefined>;
  /** Reads a current exact ready or completed identity, not a result or permission to dispatch. */
  loadRecordedInput?(operationId: string): Promise<WorkflowOperationIdentity | undefined>;
  loadOrCreate(identity: WorkflowOperationIdentity): Promise<WorkflowOperationRecord>;
  begin(
    identity: WorkflowOperationIdentity & { readonly revision: number },
  ): Promise<
    { readonly status: 'claimed'; readonly claim: string } | { readonly status: 'blocked' }
  >;
  complete(identity: Completion): Promise<boolean>;
  /** Close only the original pending unknown external dispatch, without saving any result. */
  closeUnknownExternal?(
    identity: WorkflowOperationIdentity & { readonly claim: string },
    current: () => boolean,
  ): Promise<boolean>;
}

/** Existing durable adapters keep their original boolean contract. */
export async function settleWorkflowOperation(
  journal: WorkflowOperationJournal,
  identity: Completion,
): Promise<WorkflowOperationSettlement> {
  return journal.settle
    ? journal.settle(identity)
    : (await journal.complete(identity))
      ? 'durable'
      : 'denied';
}
