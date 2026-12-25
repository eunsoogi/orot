import { appReturned, protectedDataReadable } from './conversationAppReturn';
import type { ConversationExecutionAdapter } from './conversationExecutionLease';

const inFront = (execution: ConversationExecutionAdapter) =>
  execution.currentPhase?.() === 'active';

/** Request-lifetime hooks that release the OS lease while an approved save waits
 * for the app to return and keep a committed result alive across late stops. */
export interface ApprovedSaveLeaseHost {
  release(): void;
  renew(): Promise<boolean>;
  markCommitted(): void;
  finish(): void;
}

export interface ApprovedSaveInput<T> {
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
  | { readonly status: 'refused' }
  | { readonly status: 'failed' };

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
  const awayOrLocked = async () =>
    Boolean(
      execution &&
      (left ||
        !inFront(execution) ||
        !(await protectedDataReadable(execution))),
    );
  const waitUntilReady = async (
    waitSignal: AbortSignal,
    requireRenew: boolean,
  ): Promise<'ready' | 'stopped' | 'refused'> => {
    if (!execution)
      return !sameOwner()
        ? 'refused'
        : waitSignal.aborted
          ? 'stopped'
          : 'ready';
    while (!waitSignal.aborted && sameOwner()) {
      left = false;
      if (inFront(execution) && (await protectedDataReadable(execution))) {
        if (!left && inFront(execution)) {
          if (released && requireRenew && lease) {
            if (!(await lease.renew()))
              return sameOwner() ? 'stopped' : 'refused';
            released = false;
            if (left || !inFront(execution)) continue;
          } else {
            released = false;
          }
          return 'ready';
        }
      }
      if (!released) {
        lease?.release();
        released = true;
      }
      if (!(await appReturned(execution, waitSignal, protectedDataReadable)))
        return sameOwner() ? 'stopped' : 'refused';
    }
    return sameOwner() ? 'stopped' : 'refused';
  };
  const confirm = async (): Promise<T | undefined> => {
    while (!ownerAbort.signal.aborted && sameOwner()) {
      if ((await waitUntilReady(ownerAbort.signal, false)) !== 'ready')
        return undefined;
      left = false;
      const fence = () =>
        !left &&
        !ownerAbort.signal.aborted &&
        (!execution || inFront(execution)) &&
        sameOwner();
      if (!fence()) continue;
      if (recheck && !(await recheck(ownerAbort.signal).catch(() => false))) {
        if (await awayOrLocked()) continue;
        return undefined;
      }
      if (!fence()) continue;
      const verified = await readback(fence, ownerAbort.signal).catch(
        () => undefined,
      );
      if (verified !== undefined && fence()) return verified;
      if (await awayOrLocked()) continue;
      return undefined;
    }
    return undefined;
  };
  const commit = (value: T): ApprovedSaveWriteResult<T> => {
    committed = true;
    lease?.markCommitted();
    return { status: 'committed', value };
  };
  const writeOnce = async (): Promise<ApprovedSaveWriteResult<T>> => {
    let attempted = false;
    while (!preCommitAbort.signal.aborted && sameOwner()) {
      const ready = await waitUntilReady(preCommitAbort.signal, true);
      if (ready !== 'ready')
        return ready === 'refused'
          ? { status: 'refused' }
          : { status: 'cancelled' };
      left = false;
      const fence = () =>
        !left &&
        !preCommitAbort.signal.aborted &&
        (!execution || inFront(execution)) &&
        sameOwner();
      if (!fence()) continue;
      if (
        recheck &&
        !(await recheck(preCommitAbort.signal).catch(() => false))
      ) {
        if (await awayOrLocked()) continue;
        return { status: 'refused' };
      }
      if (!fence()) continue;
      // Before writing again after an interruption or error, read the stored entry first.
      if (attempted) {
        const existing = await readback(fence, preCommitAbort.signal).catch(
          () => undefined,
        );
        if (existing !== undefined && fence()) return commit(existing);
        if (await awayOrLocked()) continue;
      }
      // Release the OS lease across the SQLite write so a lock inside the write
      // rolls back cleanly instead of racing an OS expiry abort.
      if (execution && !released) {
        lease?.release();
        released = true;
      }
      attempted = true;
      const written = await write(fence, preCommitAbort.signal).catch(
        () => undefined,
      );
      if (written !== undefined) return commit(written);
      if (preCommitAbort.signal.aborted) break;
      if (await awayOrLocked()) continue;
      return sameOwner() ? { status: 'failed' } : { status: 'refused' };
    }
    if (attempted && !ownerAbort.signal.aborted && sameOwner()) {
      const verified = await confirm();
      if (verified !== undefined) return commit(verified);
    }
    return sameOwner() ? { status: 'cancelled' } : { status: 'refused' };
  };
  const finish = () => {
    if (finished) return;
    finished = true;
    signal.removeEventListener('abort', abortPreCommit);
    unwatchOwner?.();
    unwatchExecution?.();
    lease?.finish();
    if (!committed) ownerAbort.abort();
  };
  return { write: writeOnce, confirm, finish };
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
      : { status: 'failed' };
  } finally {
    session.finish();
  }
}
