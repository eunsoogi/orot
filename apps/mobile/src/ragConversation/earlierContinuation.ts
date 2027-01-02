import { getRagConversationFailureCopy } from './copy';
import type { DisplayMessage } from './conversationDisplayMessage';
import type {
  ConversationSession,
  ConversationSessionOptions,
  ConversationSnapshot,
} from './conversationSessionTypes';
import type { StoredConversationLease } from './joinedHistoryDisplay';

/** An interrupted request at its saved row, with the ids it is drawn with. It
 * began before this start of the app, in the current or an earlier conversation. */
export type EarlierRequest = {
  readonly requestId: string;
  readonly conversation: StoredConversationLease;
  readonly question: string;
  readonly createdAt: string;
  readonly questionId: number;
  readonly answerId: number;
  /** The reviewed first reply that was already shown. */
  readonly initialResponse?: DisplayMessage['initialResponse'];
};

const placed = { restoredHistory: true, continuedInPlace: true } as const;
const requestBubble = (
  session: ConversationSession | undefined,
  requestId: string,
) =>
  session?.messages.find(
    message =>
      message.role === 'assistant' && message.toolMessageId === requestId,
  );

/** The one action on a saved row: finish the request that began there. It runs
 * in the conversation of the row, so its answer is stored with its question.
 * New messages keep going to the current conversation, after its last turn. */
export function createEarlierContinuation(input: {
  options: Pick<ConversationSessionOptions, 'coldResume' | 'retention'>;
  snapshot: () => ConversationSnapshot;
  update: (id: number, change: Partial<ConversationSession>) => void;
  valid: () => boolean;
  /** Attaches without selecting. */
  attach: (
    conversation: StoredConversationLease,
    createdAt: string,
  ) => Promise<number>;
  resume: (id: number, requestId: string) => Promise<void>;
}) {
  const { coldResume: cold, retention } = input.options;
  const running = new Set<string>();
  const attached = ({ id, version }: StoredConversationLease) =>
    input.snapshot().sessions.find(session => {
      const lease = retention?.activeLease(session.id);
      return (
        !session.quarantined && lease?.id === id && lease.version === version
      );
    });
  const ready = async (request: EarlierRequest, signal: AbortSignal) => {
    if (!cold || !input.valid()) return undefined;
    const { id, version } = request.conversation;
    return cold.readyToContinue(
      {
        requestId: request.requestId,
        sessionId: id,
        sessionVersion: version,
      },
      signal,
    );
  };
  return {
    /** The model it began with can receive the request now. */
    async earlierRequestReady(request: EarlierRequest, signal: AbortSignal) {
      return Boolean(await ready(request, signal));
    },
    /** Why it cannot go on, and whether that is because a record that it read is
     * gone. That is stored, so a new start of the app knows it too. */
    async earlierRequestFailure({ requestId, conversation }: EarlierRequest) {
      const kind = await cold
        ?.failure({
          requestId,
          sessionId: conversation.id,
          sessionVersion: conversation.version,
        })
        .catch(() => undefined);
      return {
        recordDeleted: kind === 'read_record_deleted',
        text: getRagConversationFailureCopy(kind ?? 'unavailable'),
      };
    },
    /** The conversation that runs or finished the request in this app run. */
    earlierRequestSession(request: EarlierRequest) {
      const session = attached(request.conversation);
      return requestBubble(session, request.requestId) ? session : undefined;
    },
    /** One tap, one run. False when the request was not started. */
    async continueEarlierRequest(request: EarlierRequest): Promise<boolean> {
      const { requestId, conversation } = request;
      const key = JSON.stringify([conversation.id, requestId]);
      if (running.has(key)) return false;
      running.add(key);
      try {
        const recovery = await ready(request, new AbortController().signal);
        if (!recovery || !input.valid()) return false;
        const id =
          attached(conversation)?.id ??
          (await input.attach(conversation, request.createdAt));
        const session = attached(conversation);
        if (session?.id !== id || session.busy) return false;
        const coldResume = { attempt: recovery.attempt };
        const bubble = requestBubble(session, requestId);
        input.update(id, {
          error: '',
          messages: bubble
            ? session.messages.map(message =>
                message === bubble
                  ? { ...message, incomplete: true, coldResume }
                  : message,
              )
            : [
                {
                  ...placed,
                  id: request.questionId,
                  role: 'user',
                  content: request.question,
                },
                {
                  ...placed,
                  id: request.answerId,
                  role: 'assistant',
                  content: '',
                  ...(request.initialResponse
                    ? { initialResponse: request.initialResponse }
                    : {}),
                  toolMessageId: requestId,
                  incomplete: true,
                  coldResume,
                },
                ...session.messages,
              ],
        });
        await input.resume(id, requestId);
        return true;
      } finally {
        running.delete(key);
      }
    },
  };
}
