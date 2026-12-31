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
  /** The same check, for owners that also know a narrower `current`. */
  sameOwner?(): boolean;
  /** Same owner, model, account and session regardless of app phase or post-commit stop. */
  ownerOnly?(): boolean;
  /** Recheck owner, model, account and protected data once in front. After the write of an
   * approved save, the stored request may already be stopped. */
  recheckOwner?(signal: AbortSignal, afterWrite?: boolean): Promise<boolean>;
  /** Native execution bridge used to wait for return and unlock. */
  readonly execution?: ConversationExecutionAdapter;
  recheck(signal: AbortSignal): Promise<boolean>;
  /** `app-left` means that only the device was locked; every other change has no reason. */
  watch(retire: (reason?: 'app-left') => void): () => void;
}
/** Proves the owner of one send. A new check of the saved model ends `current`; `sameChoice`
 * ends only when the person changes the model, the account or its key. */
export type TemplateSelectionProof = WarmConversationSelectionProof & {
  sameChoice(): boolean;
};
/** Belongs to the sent question, wherever the app is and whichever screen is open. Losing
 * protected data ends it. Only `recheckOwner` needs the app in front: a write waits for it. */
export type ConversationTemplateOwner = Model & ProposalOwner;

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
  const owner = proposalOwnerScope({
    execution,
    signal,
    ownerAlive: sentFrom,
    proof,
  });
  return owner.current() ? { ...model, ...owner } : undefined;
}

/** Proves one owner, for a sent and a continued turn. */
export function proposalOwnerScope(input: {
  readonly execution: ConversationExecutionAdapter;
  readonly signal: AbortSignal;
  /** The same model, account and conversation, wherever the app is. */
  readonly ownerAlive: () => boolean;
  readonly proof: Pick<TemplateSelectionProof, 'recheckOwner'>;
}): ProposalOwner {
  const { execution, signal, ownerAlive, proof } = input;
  const current = () => !signal.aborted && ownerAlive();
  const foreground = () => execution.currentPhase?.() === 'active';
  return {
    current,
    sameOwner: current,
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
          current() &&
          (await execution.protectedDataAvailable()) === true &&
          !checkSignal.aborted &&
          current() &&
          (await proof.recheckOwner(checkSignal)) &&
          !checkSignal.aborted &&
          current() &&
          (await execution.protectedDataAvailable()) === true &&
          !checkSignal.aborted &&
          current()
        );
      } catch {
        return false;
      }
    },
    watch(retire) {
      return execution.subscribe(event => {
        if (event.kind === 'protectedData' && !event.available)
          retire('app-left');
      });
    },
  };
}
