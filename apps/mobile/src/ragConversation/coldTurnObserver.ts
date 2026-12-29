import type { ConversationToolEvent } from '@orot/agent-runtime';
import { t } from '../i18n';
import type { ConversationColdRequestInput } from './conversationColdRequestInput';
import { approvedSaveOf } from './conversationApprovedSaveObserver';
import { requestIdentityObserver } from './conversationRequestIdentity';
import type {
  ConversationSession,
  PendingTurn,
} from './conversationSessionTypes';
import { proposalOwnerScope } from './conversationTemplateOwner';
import type { createConversationTurnActivity } from './conversationTurnActivity';
import type { Turn } from './conversationLifetimeEntry';
import { completedMemorySource } from './ordinaryConversationCompletionSource';
import type { RagConversationObserver } from './service';

type Cold = NonNullable<ConversationColdRequestInput['cold']>;

export const isReadable = (session: ConversationSession | undefined) =>
  !!session &&
  !session.restoring &&
  !session.restoreFailed &&
  !session.quarantined;

/** The one interrupted reply of this request, in a conversation that is free. */
export function continuableBubble(
  session: ConversationSession | undefined,
  requestId: string,
) {
  if (!session || session.busy || !isReadable(session)) return undefined;
  const [bubble, ...others] = session.messages.filter(
    value => value.role === 'assistant' && value.toolMessageId === requestId,
  );
  return others.length === 0 && bubble?.incomplete && bubble.coldResume
    ? bubble
    : undefined;
}

/** A continued question keeps no surface of its own. Only the app's own report
 * request is certainly a report; any other error stays with the conversation. */
export const continuedIntent = (question: string) =>
  question === t('conversationIntent.possibilities')
    ? ('possibilities' as const)
    : ('conversation' as const);

/** Tool events of a continued question belong to its own saved run. */
export const coldToolAdapters = (cold: Cold, requestId: string) => ({
  captureToolSources: (event: ConversationToolEvent, sessionId: string) =>
    cold.captureToolSources(event, sessionId, requestId),
  onToolEventStored: (event: ConversationToolEvent, sessionId: string) =>
    cold.onToolEventStored(event, sessionId, requestId),
});

/** The observer of a continued question: what the sent one had, for the saves
 * and the automatic memory too, in whichever conversation it belongs to. */
export function coldTurnObserver(
  input: ConversationColdRequestInput & { readonly cold: Cold },
  {
    id,
    identity,
    controller,
    turn,
    request,
    current,
    activity,
    recovery,
  }: {
    readonly id: number;
    readonly identity: Parameters<Cold['resume']>[0];
    readonly controller: AbortController;
    readonly turn: Turn;
    readonly request: PendingTurn;
    readonly current: () => boolean;
    readonly activity: ReturnType<typeof createConversationTurnActivity>;
    readonly recovery: NonNullable<Awaited<ReturnType<Cold['inspect']>>>;
  },
) {
  const { cold, retention } = input;
  const { signal } = controller;
  const { origin, model } = recovery;
  const { question } = request;
  const memory = input.ordinaryMemory?.begin(
    id,
    question,
    signal,
    origin?.spokenRequest ? 'spoken' : origin?.inputOrigin === 'composer',
  );
  const saving = input.saveRecovery.observer(id, turn, request, current);
  const execution = input.lifetime.executionObserver(controller);
  /** Independent of the app being in front and of the end of the request. */
  const ownerAlive = () => {
    const session = input.find(id);
    const lease = retention?.activeLease(id);
    return (
      cold.selectionUnchanged?.() !== false &&
      !!session &&
      !session.quarantined &&
      !session.leaseRefreshRequired &&
      lease?.id === identity.sessionId &&
      lease.version === identity.sessionVersion
    );
  };
  const owner =
    input.execution?.bridgeAvailable === true
      ? proposalOwnerScope({
          execution: input.execution,
          signal,
          ownerAlive,
          proof: {
            recheckOwner: (check, afterWrite) =>
              cold.ownsTurn(identity, model, check, afterWrite),
          },
        })
      : undefined;
  const observer: RagConversationObserver = {
    ...(memory?.wrap(
      {
        ordinaryMemorySource: () =>
          completedMemorySource(
            {
              ...identity,
              turnId: identity.requestId,
              createdAt: turn.requestCreatedAt,
            },
            question,
          ),
      },
      saving,
    ) ?? saving),
    ...execution,
    onApprovedSave: approvedSaveOf(execution, request, controller),
    ...requestIdentityObserver(retention, turn, id),
    ...activity.observer,
    expectedConversationModel: model,
    ...(owner?.current()
      ? { templateProposalOwner: { ...model, ...owner.scope(owner.current) } }
      : {}),
    onSteeringReady: store => input.steering?.bind(id, store, current),
    conversationScope: input.conversationScope(id),
    confirmPhotoResume: input.confirmPhotoResume,
  };
  observer.onOrdinaryMemoryModel?.(ownerAlive);
  return { observer, memory };
}
