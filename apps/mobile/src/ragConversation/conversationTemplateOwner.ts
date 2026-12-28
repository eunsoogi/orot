import type { ConversationExecutionAdapter } from './conversationExecutionLease';
import type { RagConversationObserver } from './conversationObserver';
import type { ContinuousConversationStore } from './conversationSelectionReady';
import type { ConversationSessionOptions } from './conversationSessionTypes';
import type { WarmConversationSelectionProof } from './conversationWarmAdmission';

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
  /** Optional internal router only; memory and other foreground actions may not borrow it. */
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
  const id = store.getSnapshot().activeId;
  const proof =
    lease &&
    requestId &&
    options.captureTemplateSelection?.({ ...model, lease, requestId });
  if (!lease || !proof) return () => false;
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

/** Bind one retained, foreground send without changing how its provider or OS lease was admitted. */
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
  const id = store.getSnapshot().activeId;
  const proof = captureTemplateSelection?.({ ...model, lease, requestId });
  if (!proof) return;
  const ownerAlive = () => {
    const snapshot = store.getSnapshot();
    const active = snapshot.sessions.find(session => session.id === id);
    const latest = retention?.activeLease(id);
    return (
      started >= 0 &&
      epoch() === started &&
      proof.current() &&
      snapshot.activeId === id &&
      !!active &&
      !active.quarantined &&
      !active.leaseRefreshRequired &&
      !active.modelSelectionPending &&
      !active.modelSelectionFailed &&
      latest?.id === lease.id &&
      latest.version === lease.version
    );
  };
  const owner = proposalOwnerScope({ execution, signal, ownerAlive, proof });
  const { sameOwner, foreground, current, scope } = owner;
  if (!current()) return;
  const retained = observer?.continuedText;
  const routing =
    retained &&
    scope(
      () => sameOwner() && (foreground() || retained.current()),
      async () => foreground() || (await retained.confirm()),
      retained.current,
    );
  return {
    ...model,
    ...scope(current),
    ...(routing && { routing }),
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
  const scope = (
    now: () => boolean,
    permit?: () => Promise<boolean>,
    keepsPhase = () => false,
  ): ProposalOwner => ({
    current: now,
    sameOwner,
    ownerOnly: ownerAlive,
    execution,
    async recheckOwner(checkSignal, afterWrite) {
      try {
        return (
          !checkSignal.aborted &&
          foreground() &&
          ownerAlive() &&
          (await execution.protectedDataAvailable()) === true &&
          !checkSignal.aborted &&
          foreground() &&
          ownerAlive() &&
          (await proof.recheckOwner(checkSignal, afterWrite)) &&
          !checkSignal.aborted &&
          foreground() &&
          ownerAlive() &&
          (await execution.protectedDataAvailable()) === true &&
          !checkSignal.aborted &&
          foreground() &&
          ownerAlive()
        );
      } catch {
        return false;
      }
    },
    async recheck(checkSignal) {
      try {
        return (
          !checkSignal.aborted &&
          now() &&
          (!permit || (await permit())) &&
          (await execution.protectedDataAvailable()) === true &&
          !checkSignal.aborted &&
          now() &&
          (await proof.recheckOwner(checkSignal)) &&
          !checkSignal.aborted &&
          now() &&
          (await execution.protectedDataAvailable()) === true &&
          (!permit || (await permit())) &&
          !checkSignal.aborted &&
          now()
        );
      } catch {
        return false;
      }
    },
    watch(retire) {
      return execution.subscribe(event => {
        if (
          (event.kind === 'phase' && (!keepsPhase() || !now())) ||
          (event.kind === 'protectedData' && !event.available)
        )
          retire('app-left');
      });
    },
  });
  return { sameOwner, foreground, current, scope };
}
