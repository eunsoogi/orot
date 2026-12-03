import type {
  EncounterApproval,
  EncounterCandidate,
  EncounterGraphResult,
  EncounterPending,
  ExecutionConsentPort,
} from '@orot/agent-runtime';
import type { ReviewDiagnostics } from './diagnostics';

export type ReviewResult =
  | (EncounterGraphResult & {
      readonly retireSignal?: AbortSignal;
      readonly canPresent?: () => boolean;
    })
  | {
      status:
        | 'idle'
        | 'no-transcript'
        | 'selection-required'
        | 'consent-denied'
        | 'transcript-too-long'
        | 'review-capacity'
        | 'invalid-candidates';
    };
export interface EncounterReviewService {
  diagnostics?: ReviewDiagnostics;
  restore(
    sourceId: string,
    signal: AbortSignal,
    lifetime?: AbortSignal,
  ): Promise<ReviewResult>;
  start(
    sourceId: string,
    consent: ExecutionConsentPort,
    signal: AbortSignal,
    lifetime?: AbortSignal,
    progress?: (completed: number) => void,
  ): Promise<ReviewResult>;
  decide(
    sourceId: string,
    approval: EncounterApproval,
    signal: AbortSignal,
  ): Promise<ReviewResult>;
}
export interface ReviewState {
  status: ReviewResult['status'] | 'loading' | 'running' | 'saving';
  pending?: EncounterPending;
  completedBatches?: number;
  candidates: EncounterCandidate[];
  selected: string[];
}

/** A completed empty checkpoint is history, not an actionable review draft. */
export function hasPendingEncounterCandidates(state: ReviewState) {
  return (
    state.status === 'pending' && (state.pending?.candidates.length ?? 0) > 0
  );
}

/** One controller owns a source for its mounted lifetime; geometry never controls its identity. */
export class EncounterReviewController {
  state: ReviewState = { status: 'loading', candidates: [], selected: [] };
  private operation?: AbortController;
  private disposed = false;
  private lifetime = new AbortController();
  private retirePending?: () => void;
  private confirmPending?: () => boolean;
  constructor(
    readonly sourceId: string,
    private readonly service: EncounterReviewService,
    private readonly publish: (state: ReviewState) => void,
  ) {}
  private set(state: ReviewState) {
    if (this.disposed) return;
    this.state = state;
    this.publish(state);
  }
  get busy() {
    return Boolean(this.operation);
  }
  get dirty() {
    return hasPendingEncounterCandidates(this.state);
  }
  private async run(
    status: 'loading' | 'running' | 'saving',
    action: (signal: AbortSignal) => Promise<ReviewResult>,
  ) {
    if (this.operation || this.disposed) return;
    const operation = new AbortController();
    this.operation = operation;
    this.service.diagnostics?.begin(status, this.sourceId);
    const diagnostics = this.service.diagnostics?.current();
    this.set({ ...this.state, status, completedBatches: undefined });
    let result: ReviewResult;
    try {
      result = await action(operation.signal);
    } catch (error) {
      diagnostics?.caught(error);
      result = { status: 'unavailable' };
    }
    if (this.operation !== operation || this.disposed) return;
    this.operation = undefined;
    if (operation.signal.aborted) result = { status: 'cancelled' };
    this.retirePending?.();
    this.retirePending = undefined;
    this.confirmPending = undefined;
    if (result.status === 'pending') {
      // Keep the displayed original immutable. Edits and exclusions are a separate gesture payload.
      const pending = JSON.parse(
        JSON.stringify(result.pending),
      ) as EncounterPending;
      const retire = result.retireSignal;
      if (retire) {
        const invalidate = () => {
          if (!this.busy && this.state.pending === pending)
            this.set({ status: 'unavailable', candidates: [], selected: [] });
        };
        retire.addEventListener('abort', invalidate, { once: true });
        this.retirePending = () =>
          retire.removeEventListener('abort', invalidate);
      }
      const next: ReviewState = {
        status: 'pending',
        pending,
        candidates: pending.candidates.map(candidate => ({ ...candidate })),
        selected:
          pending.candidates.length > 32
            ? []
            : pending.candidates.map(candidate => candidate.id),
      };
      // Apple receipts must still be live at initial publication and later gestures.
      this.confirmPending = result.canPresent;
      if (retire?.aborted || this.confirmPending?.() === false) {
        this.retirePending?.();
        this.retirePending = undefined;
        this.set({ status: 'unavailable', candidates: [], selected: [] });
      } else {
        this.set(next);
      }
    } else this.set({ status: result.status, candidates: [], selected: [] });
    diagnostics?.settled(this.state.status);
  }
  restore() {
    return this.run('loading', signal =>
      this.service.restore(this.sourceId, signal, this.lifetime.signal),
    );
  }
  activate() {
    this.disposed = false;
    if (this.lifetime.signal.aborted) this.lifetime = new AbortController();
  }
  start(consent: ExecutionConsentPort) {
    return this.run('running', signal =>
      this.service.start(
        this.sourceId,
        consent,
        signal,
        this.lifetime.signal,
        completed => {
          if (
            !signal.aborted &&
            this.operation?.signal === signal &&
            this.state.status === 'running'
          )
            this.set({ ...this.state, completedBatches: completed });
        },
      ),
    );
  }
  /** Candidate IDs repeat across generations. A rendered gesture may only
   * target the exact presented snapshot, even if a checkpoint is reread. */
  private ownsPending(expected: EncounterPending | undefined) {
    return (
      !this.busy &&
      this.state.status === 'pending' &&
      this.state.pending === expected &&
      this.confirmPending?.() !== false
    );
  }
  edit(
    id: string,
    field: 'text' | 'dosageInstruction',
    text: string,
    expected = this.state.pending,
  ) {
    if (!this.ownsPending(expected)) return;
    this.set({
      ...this.state,
      candidates: this.state.candidates.map(candidate =>
        candidate.id === id &&
        (field === 'text' || candidate.kind === 'medication')
          ? { ...candidate, [field]: text }
          : candidate,
      ),
    });
  }
  toggle(id: string, expected = this.state.pending) {
    if (!this.ownsPending(expected)) return;
    this.set({
      ...this.state,
      selected: this.state.selected.includes(id)
        ? this.state.selected.filter(value => value !== id)
        : [...this.state.selected, id],
    });
  }
  decide(decision: 'approve' | 'deny', expected = this.state.pending) {
    if (
      !this.ownsPending(expected) ||
      !this.dirty ||
      !this.state.pending ||
      (decision === 'approve' && !this.state.selected.length)
    )
      return Promise.resolve();
    const approval: EncounterApproval = {
      pending: this.state.pending,
      decision,
      candidates:
        decision === 'deny'
          ? []
          : this.state.candidates
              .filter(candidate => this.state.selected.includes(candidate.id))
              .map(candidate =>
                // Removing an optional description must not submit an invalid empty dosage string.
                candidate.dosageInstruction !== undefined &&
                !candidate.dosageInstruction.trim()
                  ? { ...candidate, dosageInstruction: undefined }
                  : candidate,
              ),
      reviewerId: 'local-user',
      reviewedAt: new Date().toISOString(),
    };
    return this.run('saving', signal =>
      this.service.decide(this.sourceId, approval, signal),
    );
  }
  cancel() {
    this.operation?.abort();
  }
  dispose() {
    this.disposed = true;
    this.retirePending?.();
    this.retirePending = undefined;
    this.confirmPending = undefined;
    this.lifetime.abort();
    const operation = this.operation;
    this.operation = undefined;
    operation?.abort();
  }
}
