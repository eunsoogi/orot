import type { ReturnedInputModel } from './conversationReturnedInput';
import type {
  ConversationSession,
  ConversationSnapshot,
  ConversationSender,
  ConversationSessionOptions,
} from './conversationSessionTypes';
import { messageNotSent } from './unsentComposer';
import type { ConversationInitialPageAdmission } from './conversationHistoryPage';
import type { SourceDeletionEvent } from '../storage/localDataClearEvents';

export type ContinuousConversationStore = {
  getSnapshot(): ConversationSnapshot;
  selectionEpoch?(id: number): number | undefined;
  subscribe?(listener: () => void): () => void;
  toolSourceSessionId(id: number): string | null;
  attachExisting(
    id: string,
    version: number,
    updatedAt: string,
    select?: boolean,
    current?: () => boolean,
    signal?: AbortSignal,
    initialAdmission?: ConversationInitialPageAdmission,
    beforeActivation?: (id: number) => void,
  ): Promise<number>;
  refreshLease(
    id: number,
    lease: { id: string; version: number },
    current: () => boolean,
    signal: AbortSignal,
  ): Promise<void>;
  select(id: number): void;
  cancel(id: number): void;
  /** Says that a typed question came back because its request did not leave. */
  returnUnsent?(id: number): boolean;
  prepareReturnUnsent?(id: number, target?: ReturnedInputModel): void;
  remove(
    ...args: Parameters<
      ReturnType<
        typeof import('./conversationSessionRemoval').createConversationSessionRemoval
      >['remove']
    >
  ): ReturnType<
    ReturnType<
      typeof import('./conversationSessionRemoval').createConversationSessionRemoval
    >['remove']
  >;
  refreshAfterSourceDeletionOwned(
    event: SourceDeletionEvent,
    deferReloadId?: number,
  ): void;
  create(): void;
  dispose(): void;
  invalidateAll(): void;
  retryInitialRestore(
    id: number,
    durableId: string,
    signal: AbortSignal,
    displayAdmission?: () => boolean,
    initialAdmission?: ConversationInitialPageAdmission,
  ): Promise<void>;
  send(id: number, sender: ConversationSender): Promise<void>;
  sendPrompt(
    id: number,
    prompt: string,
    sender: ConversationSender,
  ): Promise<void>;
};

/** Match the live selected local session, never a soft-removed/refreshing lease. */
export function activeRestoringConversation(
  snapshot: ConversationSnapshot,
  retention?: ConversationSessionOptions['retention'],
) {
  const active = snapshot.sessions.find(item => item.id === snapshot.activeId);
  const lease = retention?.activeLease(snapshot.activeId);
  if (
    active?.restoring &&
    !active.quarantined &&
    !active.leaseRefreshRequired &&
    lease
  )
    return { sessionId: active.id, lease: { ...lease } };
  return undefined;
}

/** Moving on to another conversation stops what the previous one was doing. A
 * Send that was still being checked there must not take the selection down with
 * it; the person is told that it was not sent. */
export function conversationHandover(
  store: Pick<
    ContinuousConversationStore,
    'getSnapshot' | 'cancel' | 'returnUnsent' | 'prepareReturnUnsent'
  >,
  update: (id: number, change: Partial<ConversationSession>) => void,
) {
  let leaving = false;
  return {
    leaving: () => leaving,
    leave(id: number, origin?: 'send' | 'report', target?: ReturnedInputModel) {
      const session = store.getSnapshot().sessions.find(item => item.id === id);
      leaving = true;
      if (session?.busy)
        store.prepareReturnUnsent?.(
          id,
          origin === 'report' ? undefined : target,
        );
      try {
        store.cancel(id);
      } finally {
        leaving = false;
      }
      if (session?.busy) store.returnUnsent?.(id);
      // A report starts again in the conversation that it asked for.
      if (session?.preparingSend && origin !== 'report')
        update(id, messageNotSent());
    },
  };
}

/** Whether the selected conversation has a usable model admission, independent
 * of ordinary composer retry-preflight. This is also the live saved-detail
 * readiness decision before offering a regeneration action. */
export function hasAdmittedConversationSelection(
  session: ConversationSession | undefined,
): session is ConversationSession {
  return (
    Boolean(session) &&
    !session?.quarantined &&
    !session?.modelSelectionPending &&
    !session?.modelSelectionFailed
  );
}

/** Join the current selection without dispatching into a stale or quarantined session. */
export function conversationSelectionReady(input: {
  enabled: boolean;
  snapshot(): ConversationSnapshot;
  synchronize(): Promise<void>;
  controller(): AbortController | undefined;
  disposed(): boolean;
  /** The selection itself is moving on to another conversation. */
  leaving(): boolean;
  cancel(): void;
}) {
  return async (id: number, signal?: AbortSignal) => {
    if (signal?.aborted) return false;
    if (!input.enabled) return true;
    const work = input.synchronize();
    const expected = input.controller();
    const cancel = () => {
      if (input.controller() === expected && !input.leaving()) input.cancel();
    };
    signal?.addEventListener('abort', cancel, { once: true });
    if (signal?.aborted) cancel();
    try {
      await work;
    } finally {
      signal?.removeEventListener('abort', cancel);
    }
    if (
      signal?.aborted ||
      input.disposed() ||
      expected !== input.controller() ||
      expected?.signal.aborted
    )
      return false;
    const snapshot = input.snapshot();
    const session = snapshot.sessions.find(item => item.id === id);
    return (
      snapshot.activeId === id && hasAdmittedConversationSelection(session)
    );
  };
}

type SelectionTarget = Awaited<
  ReturnType<NonNullable<ConversationSessionOptions['continuousSession']>>
>;
type Lease = { readonly id: string; readonly version: number };
export type InterruptedConversation = {
  sessionId: number;
  lease: Lease;
  model: SelectionTarget['model'];
};
const sameLease = (a: Lease | undefined | null, b: Lease) =>
  a?.id === b.id && a.version === b.version;

export function matchesInterruptedConversation(
  interrupted: InterruptedConversation | undefined,
  session: ConversationSession,
  startId: number,
  activeId: number,
  target: SelectionTarget,
  attached: Lease | undefined | null,
) {
  return (
    session.id === startId &&
    activeId === session.id &&
    !session.quarantined &&
    interrupted?.sessionId === session.id &&
    sameLease(interrupted.lease, target) &&
    interrupted.model.providerId === target.model.providerId &&
    interrupted.model.modelId === target.model.modelId &&
    sameLease(attached, target)
  );
}

/** A restarted archive never borrows another active local or durable lease. */
export function ownsActiveArchiveLease(
  snapshot: ConversationSnapshot,
  retention: ConversationSessionOptions['retention'],
  id: number,
  target: Lease,
) {
  const session = snapshot.sessions.find(item => item.id === id);
  return (
    snapshot.activeId === id &&
    !!session &&
    !session.quarantined &&
    !session.leaseRefreshRequired &&
    sameLease(retention?.activeLease(id), target)
  );
}
