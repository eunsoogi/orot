import { appReturned, protectedDataReadable } from './conversationAppReturn';
import type { ConversationExecutionAdapter } from './conversationExecutionLease';
import { UnwrittenSaveError } from '../storage/unwrittenSave';

const inFront = (execution: ConversationExecutionAdapter) =>
  execution.currentPhase?.() === 'active';

/** Request-lifetime hooks that release the OS lease while an approved save waits
 * for the app to return and keep a committed result alive across late stops. */
export interface ApprovedSaveLeaseHost {
  release(): void;
  renew(): Promise<boolean>;
  markCommitted?(): void;
  finish?(): void;
}

export interface ApprovedSaveInput<T> {
  /** Without it nothing can be held for a return, as in a Live voice call: one
   * attempt is made, a stop also ends the confirmation, and errors are kept. */
  readonly execution?: ConversationExecutionAdapter;
  readonly lease?: ApprovedSaveLeaseHost;
  /** Stops or expires the request before the write commits. After commit, only
   * an owner/account/model/source change can retire confirmation. */
  readonly signal: AbortSignal;
  /** Whether the owner, account, model, displayed questions and source are
   * still the same, regardless of app phase or post-commit stop. */
  readonly sameOwner: () => boolean;
  /** Optional listener that fires immediately when ownership is lost while held. */
  readonly watchOwner?: (onLost: () => void) => () => void;
  /** Fresh foreground/device/owner check run right before writing and confirming. */
  readonly recheck?: (signal: AbortSignal) => Promise<boolean>;
  /** Writes the approved entry once while `fence()` remains true through commit. */
  readonly write: (
    fence: () => boolean,
    signal: AbortSignal,
  ) => Promise<T | undefined>;
  /** Proves the stored entry from storage before retrying an error and after commit. */
  readonly readback: (
    fence: () => boolean,
    signal: AbortSignal,
  ) => Promise<T | undefined>;
}

export type ApprovedSaveWriteResult<T> =
  | { readonly status: 'committed'; readonly value: T }
  | { readonly status: 'cancelled' }
  /** The writer or a check refused, so nothing was stored. */
  | { readonly status: 'refused' }
  /** An error came instead of an answer. What is stored could not be proven. */
  | { readonly status: 'failed'; readonly error: unknown };

/** Keeps "surely not written" apart from "unknown" for the caller of a save. */
export const approvedSaveError = (
  outcome: Exclude<ApprovedSaveWriteResult<unknown>, { status: 'committed' }>,
  message: string,
) =>
  outcome.status === 'failed' ? outcome.error : new UnwrittenSaveError(message);

export interface ApprovedSaveSession<T> {
  write(): Promise<ApprovedSaveWriteResult<T>>;
  confirm(): Promise<T | undefined>;
  finish(): void;
}

/** Shared step for every approved save in text Conversation (and future
 * model-free saves): wait until the app is in front and protected data is
 * readable, recheck ownership, read back before retrying after an error, write
 * once, and confirm from the stored entry after return. */
export function createApprovedSaveSession<T>(
  input: ApprovedSaveInput<T>,
): ApprovedSaveSession<T> {
  const { execution, lease, signal, sameOwner, recheck, write, readback } =
    input;
  const ownerAbort = new AbortController();
  const preCommitAbort = new AbortController();
  const abortOwner = () => {
    ownerAbort.abort();
    preCommitAbort.abort();
  };
  const abortPreCommit = () => preCommitAbort.abort();
  if (signal.aborted) preCommitAbort.abort();
  else signal.addEventListener('abort', abortPreCommit, { once: true });
  const unwatchOwner = input.watchOwner?.(abortOwner);
  let left = false;
  const unwatchExecution = execution?.subscribe(event => {
    if (
      event.kind === 'phase' ||
      (event.kind === 'protectedData' && !event.available)
    )
      left = true;
  });
  let released = false;
  let committed = false;
  let finished = false;
  const confirmSignal = execution ? ownerAbort.signal : preCommitAbort.signal;
  const releaseLease = () => {
    if (!released) lease?.release();
    released = true;
  };
  const renewLease = async () => {
    if (!released || !lease) return true;
    released = !(await lease.renew());
    // A lease that arrived after the person left again must not end the request.
    if (released) lease.release();
    return !released;
  };
  const awayOrLocked = async () =>
    Boolean(
      execution &&
      (left ||
        !inFront(execution) ||
        !(await protectedDataReadable(execution))),
    );
  const fenceFor = (until: AbortSignal) => () =>
    !left &&
    !until.aborted &&
    (!execution || inFront(execution)) &&
    sameOwner();
  const waitUntilReady = async (
    until: AbortSignal,
    renew: boolean,
  ): Promise<'ready' | 'cancelled' | 'refused'> => {
    const ended = () => (sameOwner() ? 'cancelled' : 'refused');
    while (!until.aborted && sameOwner()) {
      left = false;
      if (!execution) return 'ready';
      if (!(await awayOrLocked())) {
        if (renew && !(await renewLease())) {
          if (until.aborted || !(await awayOrLocked())) return ended();
        } else if (!left && inFront(execution)) return 'ready';
        continue;
      }
      releaseLease();
      if (!(await appReturned(execution, until, protectedDataReadable)))
        return ended();
    }
    return ended();
  };
  const confirm = async (): Promise<T | undefined> => {
    const fence = fenceFor(confirmSignal);
    while ((await waitUntilReady(confirmSignal, false)) === 'ready') {
      const owned =
        !recheck || (await recheck(confirmSignal).catch(() => false));
      const verified =
        owned && fence()
          ? await readback(fence, confirmSignal).catch(() => undefined)
          : undefined;
      if (verified !== undefined && fence()) {
        // What follows the save runs under execution time again.
        if (signal.aborted || (await renewLease())) return verified;
        if (signal.aborted || !(await awayOrLocked())) return verified;
      } else if (!(await awayOrLocked())) return undefined;
    }
    return undefined;
  };
  const commit = (value: T): ApprovedSaveWriteResult<T> => {
    committed = true;
    lease?.markCommitted?.();
    return { status: 'committed', value };
  };
  const writeOnce = async (): Promise<ApprovedSaveWriteResult<T>> => {
    const until = preCommitAbort.signal;
    const fence = fenceFor(until);
    let attempted = false;
    while (!until.aborted && sameOwner()) {
      const ready = await waitUntilReady(until, true);
      if (ready === 'refused') return { status: ready };
      if (ready === 'cancelled') break;
      if (recheck && !(await recheck(until).catch(() => false))) {
        if (await awayOrLocked()) continue;
        return { status: 'refused' };
      }
      if (execution && !fence()) continue;
      // Before writing again after an interruption, read the stored entry first.
      if (attempted) {
        const existing = await readback(fence, until).catch(() => undefined);
        if (existing !== undefined && fence()) return commit(existing);
        if (await awayOrLocked()) continue;
      }
      // Release the OS lease across the SQLite write so a lock inside the write
      // rolls back cleanly instead of racing an OS expiry abort.
      if (execution) releaseLease();
      attempted = true;
      let failure: { readonly error: unknown } | undefined;
      try {
        const written = await write(fence, until);
        if (written !== undefined) return commit(written);
      } catch (error) {
        failure = { error };
      }
      if (execution) {
        if (until.aborted) break;
        if (await awayOrLocked()) continue;
      }
      if (!failure || failure.error instanceof UnwrittenSaveError)
        return { status: 'refused' };
      // The error may have come after the commit; only the stored entry can tell.
      const stored = execution ? await confirm() : undefined;
      return stored !== undefined
        ? commit(stored)
        : { status: 'failed', ...failure };
    }
    if (attempted && !ownerAbort.signal.aborted && sameOwner()) {
      const verified = await confirm();
      if (verified !== undefined) return commit(verified);
    }
    return { status: sameOwner() ? 'cancelled' : 'refused' };
  };
  const finish = () => {
    if (finished) return;
    finished = true;
    signal.removeEventListener('abort', abortPreCommit);
    unwatchOwner?.();
    unwatchExecution?.();
    lease?.finish?.();
    if (!committed) ownerAbort.abort();
  };
  return {
    async write() {
      const outcome = await writeOnce();
      // The request goes on to say that nothing was saved.
      if (outcome.status === 'refused' || outcome.status === 'failed')
        await renewLease();
      return outcome;
    },
    confirm,
    finish,
  };
}

/** Runs both the held write and the post-commit readback in one call. */
export async function carryOutApprovedSave<T>(
  input: ApprovedSaveInput<T>,
): Promise<ApprovedSaveWriteResult<T>> {
  const session = createApprovedSaveSession(input);
  try {
    const written = await session.write();
    if (written.status !== 'committed') return written;
    const confirmed = await session.confirm();
    return confirmed !== undefined
      ? { status: 'committed', value: confirmed }
      : {
          status: 'failed',
          error: new Error('The stored entry could not be confirmed.'),
        };
  } finally {
    session.finish();
  }
}
