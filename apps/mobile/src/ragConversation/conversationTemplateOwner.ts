import type { RagConversationObserver } from './conversationObserver';
import type { ContinuousConversationStore } from './conversationSelectionReady';
import type { ConversationSessionOptions } from './conversationSessionTypes';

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
  recheck(signal: AbortSignal): Promise<boolean>;
  /** `app-left` means that only the app was left or locked; every other change has no reason. */
  watch(retire: (reason?: 'app-left') => void): () => void;
}
export interface ConversationTemplateOwner extends Model, ProposalOwner {
  /** The same request, account, model and conversation, also while the app is away. It permits
   * keeping a choice in memory, never a write or a send. */
  readonly sameOwner?: () => boolean;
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
  const sameOwner = () => {
    const snapshot = store.getSnapshot();
    const active = snapshot.sessions.find(session => session.id === id);
    const latest = retention?.activeLease(id);
    return (
      !signal.aborted &&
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
  const foreground = () => execution.currentPhase?.() === 'active';
  const current = () => foreground() && sameOwner();
  if (!current()) return;
  const scope = (
    now: () => boolean,
    permit?: () => Promise<boolean>,
    keepsPhase = () => false,
  ): ProposalOwner => ({
    current: now,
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
    sameOwner,
    ...(routing && { routing }),
  };
}
