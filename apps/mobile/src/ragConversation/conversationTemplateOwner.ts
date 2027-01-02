import type { ConversationExecutionAdapter } from './conversationExecutionLease';
import type { RagConversationObserver } from './conversationObserver';
import type { ContinuousConversationStore } from './conversationSelectionReady';
import type { ConversationSessionOptions } from './conversationSessionTypes';
import type { WarmConversationSelectionProof } from './conversationWarmAdmission';
import { waitAndVerifyConversationConfirmation } from './waitForConversationConfirmation';

type Model = Pick<
  NonNullable<RagConversationObserver['expectedConversationModel']>,
  'providerId' | 'modelId'
>;
export type TemplateSelectionIdentity = Model & {
  readonly lease: NonNullable<RagConversationObserver['retentionSession']>;
  readonly requestId: string;
};
interface ProposalOwner {
  current(): boolean;
  /** Same owner, model, account and session regardless of whether the app is in front. */
  sameOwner?(): boolean;
  /** Same owner, model, account and session regardless of app phase or post-commit stop. */
  ownerOnly?(): boolean;
  /** Recheck owner, model, account and protected data once in front. After the write of an
   * approved save, the stored request may already be stopped. */
  recheckOwner?(signal: AbortSignal, afterWrite?: boolean): Promise<boolean>;
  /** Native execution bridge used to wait for return and unlock. */
  readonly execution?: ConversationExecutionAdapter;
  recheck(signal: AbortSignal): Promise<boolean>;
  /** `app-left` means that only the app was left or locked; every other change has no reason. */
  watch(retire: (reason?: 'app-left') => void): () => void;
}
/** Proves the owner of one send. A new check of the saved model ends `current`; `sameChoice`
 * ends only when the person changes the model, the account or its key. */
export type TemplateSelectionProof = WarmConversationSelectionProof & {
  sameChoice(): boolean;
};
export interface ConversationTemplateOwner extends Model, ProposalOwner {
  waitForConfirmation?(signal: AbortSignal): Promise<boolean>;
  /** The internal router only, wherever the app is; memory and other foreground actions may not
   * borrow it. Leaving the app does not end a sent question, but losing protected data does. */
  readonly routing?: ProposalOwner;
}

/** An opening that came with the template choice and still needs its review. */
export type PreparedTemplateOpening = Readonly<{
  request: string;
  owner: ConversationTemplateOwner;
  recipient: string;
  remoteProcessing: boolean;
  opening?: Readonly<{ text: string; layout: 'plain' | 'card' }>;
}>;

/** The conversation that a send belongs to; another one may be open by now. */
const sessionOfLease = (
  store: ContinuousConversationStore,
  { retention }: ConversationSessionOptions,
  lease: TemplateSelectionIdentity['lease'] | undefined,
) =>
  store
    .getSnapshot()
    .sessions.find(
      session => lease && retention?.activeLease(session.id)?.id === lease.id,
    )?.id;

/** Whether the model, account and saved conversation of this send are still the same, wherever
 * the app is. Every later send checks the model again, so a memory that waits for the person
 * cannot depend on the number of that check. An owner that cannot be proved never counts. */
export function captureConversationMemoryOwner(
  store: ContinuousConversationStore,
  options: ConversationSessionOptions,
  model: Model,
  observer?: RagConversationObserver,
): () => boolean {
  const lease = observer?.retentionSession;
  const requestId = observer?.retentionRequestId;
  const id = sessionOfLease(store, options, lease);
  const proof =
    lease &&
    requestId &&
    options.captureTemplateSelection?.({ ...model, lease, requestId });
  if (!lease || !proof || id === undefined) return () => false;
  return () => {
    const latest = options.retention?.activeLease(id);
    const session = store.getSnapshot().sessions.find(item => item.id === id);
    return (
      proof.sameChoice() &&
      !!session &&
      !session.leaseRefreshRequired &&
      latest?.id === lease.id &&
      latest.version === lease.version
    );
  };
}

/** Bind one retained send without changing how its provider or OS lease was admitted. */
export function captureConversationTemplateOwner(
  store: ContinuousConversationStore,
  options: ConversationSessionOptions,
  epoch: () => number,
  model: Model,
  signal?: AbortSignal,
  observer?: RagConversationObserver,
): ConversationTemplateOwner | undefined {
  const { execution, retention, captureTemplateSelection } = options;
  const lease = observer?.retentionSession;
  const requestId = observer?.retentionRequestId;
  if (
    !signal ||
    !lease ||
    !requestId ||
    !execution ||
    execution.bridgeAvailable !== true
  )
    return;
  const started = epoch();
  const id = sessionOfLease(store, options, lease);
  const proof = captureTemplateSelection?.({ ...model, lease, requestId });
  if (!proof || id === undefined) return;
  const sentFrom = () => {
    const active = store
      .getSnapshot()
      .sessions.find(session => session.id === id);
    const latest = retention?.activeLease(id);
    return (
      started >= 0 &&
      epoch() === started &&
      proof.current() &&
      !!active &&
      !active.quarantined &&
      !active.leaseRefreshRequired &&
      !active.modelSelectionPending &&
      !active.modelSelectionFailed &&
      latest?.id === lease.id &&
      latest.version === lease.version
    );
  };
  // The question goes on while another conversation is open. A save in front of
  // the person still needs this one to be open.
  const router = proposalOwnerScope({
    execution,
    signal,
    ownerAlive: sentFrom,
    proof,
  });
  if (!router.sameOwner()) return;
  const { current, scope, verify } = proposalOwnerScope({
    execution,
    signal,
    ownerAlive: () => store.getSnapshot().activeId === id && sentFrom(),
    proof,
  });
  return {
    ...model,
    ...scope(current),
    waitForConfirmation: checkSignal =>
      waitAndVerifyConversationConfirmation({
        signal: checkSignal,
        execution,
        owns: router.sameOwner,
        current,
        subscribeStore: check => store.subscribe?.(check),
        verify: (alive, stillReady) => verify(checkSignal, alive, stillReady),
      }),
    routing: router.scope(router.sameOwner, true),
  };
}

/** Proves one owner in front of the person, for a sent and a continued turn. */
export function proposalOwnerScope(input: {
  readonly execution: ConversationExecutionAdapter;
  readonly signal: AbortSignal;
  /** The same model, account and conversation, wherever the app is. */
  readonly ownerAlive: () => boolean;
  readonly proof: Pick<TemplateSelectionProof, 'recheckOwner'>;
}) {
  const { execution, signal, ownerAlive, proof } = input;
  const sameOwner = () => !signal.aborted && ownerAlive();
  const foreground = () => execution.currentPhase?.() === 'active';
  const current = () => foreground() && sameOwner();
  const checkWith = async (
    checkSignal: AbortSignal,
    alive: () => boolean,
    stillReady: () => boolean,
    afterWrite?: boolean,
  ): Promise<'ready' | 'retry' | 'failed'> => {
    try {
      if (checkSignal.aborted || !alive()) return 'failed';
      if (!stillReady()) return 'retry';
      if ((await execution.protectedDataAvailable()) !== true) return 'failed';
      if (checkSignal.aborted || !alive()) return 'failed';
      if (!stillReady()) return 'retry';
      if (!(await proof.recheckOwner(checkSignal, afterWrite))) return 'failed';
      if (checkSignal.aborted || !alive()) return 'failed';
      if (!stillReady()) return 'retry';
      if ((await execution.protectedDataAvailable()) !== true) return 'failed';
      if (checkSignal.aborted || !alive()) return 'failed';
      return stillReady() ? 'ready' : 'retry';
    } catch {
      return 'failed';
    }
  };
  const scope = (now: () => boolean, keepsPhase = false): ProposalOwner => ({
    current: now,
    sameOwner,
    ownerOnly: ownerAlive,
    execution,
    recheckOwner: (checkSignal, afterWrite) =>
      checkWith(
        checkSignal,
        () => foreground() && ownerAlive(),
        () => foreground() && ownerAlive(),
        afterWrite,
      ).then(outcome => outcome === 'ready'),
    recheck: checkSignal =>
      checkWith(checkSignal, now, now).then(outcome => outcome === 'ready'),
    watch(retire) {
      return execution.subscribe(event => {
        if (
          (event.kind === 'phase' && !keepsPhase) ||
          (event.kind === 'protectedData' && !event.available)
        )
          retire('app-left');
      });
    },
  });
  return { sameOwner, foreground, current, scope, verify: checkWith };
}
