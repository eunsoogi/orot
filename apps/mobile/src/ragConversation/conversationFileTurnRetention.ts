import { t } from '../i18n';
import { requestError } from './conversationError';
import type { ConversationAttachedFile } from './conversationAttachedFile';
import type { RagConversationObserver } from './conversationObserver';
import type { createConversationRequestSaveRecovery } from './conversationRequestSaveRecovery';
import type {
  ConversationSession,
  ConversationSessionOptions,
  PendingTurn,
} from './conversationSessionTypes';

type Retention = NonNullable<ConversationSessionOptions['retention']>;
type Turn = Awaited<ReturnType<Retention['beginTurn']>>;
type SaveObserver = Required<
  Pick<RagConversationObserver, 'onRetentionCandidate' | 'onRetentionFailure'>
>;

export type SavedFileTurn = {
  readonly toolMessageId: string;
  readonly committed: boolean;
  readonly attachedFile: ConversationAttachedFile;
  readonly answerCreatedAt?: string;
};

/**
 * Saves a file question the way a typed one is saved, but starts only once a
 * valid answer exists. The file cannot be read again, so a question that ends
 * without an answer must leave nothing to resume, retry or remove.
 */
export function createConversationFileTurnRetention(
  owner: {
    readonly retention?: Retention;
    readonly saveRecovery: ReturnType<
      typeof createConversationRequestSaveRecovery
    >;
    readonly find: (id: number) => ConversationSession | undefined;
    readonly update: (id: number, change: Partial<ConversationSession>) => void;
  },
  id: number,
  request: PendingTurn,
  current: () => boolean,
) {
  if (!request.localFileDraft) return undefined;
  const { retention, saveRecovery, find, update } = owner;
  let turn: Turn | undefined;
  let save: ReturnType<typeof saveRecovery.observer> | undefined;
  let attachedFile: ConversationAttachedFile | undefined;
  const observer: SaveObserver | undefined = retention && {
    async onRetentionCandidate(candidate, signal) {
      if (!candidate.attachedFile || !current())
        throw new Error('The file answer cannot be saved.');
      attachedFile = candidate.attachedFile;
      turn = await retention.beginTurn(id, signal);
      const delivery = find(id)?.messages.find(
        message => message.id === request.userMessageId,
      )?.delivery;
      if (delivery) turn.retainDelivery(delivery);
      save = saveRecovery.observer(id, turn, request, current);
      await save.onRetentionCandidate?.(candidate, signal);
    },
    onRetentionFailure() {
      if (save) save.onRetentionFailure?.();
      else if (current())
        update(
          id,
          requestError(
            t('ragConversation.conversation.answerSaveFailed'),
            'save',
            request,
          ),
        );
    },
  };
  return {
    observer,
    /** Also set after a failed write, which can be saved again. */
    saved: (): SavedFileTurn | undefined =>
      save && turn && attachedFile
        ? {
            toolMessageId: turn.toolMessageId,
            committed: request.committed,
            attachedFile,
            answerCreatedAt: turn.answerCreatedAt(),
          }
        : undefined,
  };
}
