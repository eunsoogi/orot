import type { EvidenceReference } from '@orot/agent-runtime';
import { conversationSessionErrorState } from './conversationSessionErrorState';
import { createConversationDurableIdentity } from './conversationDurableIdentity';
import {
  latestOverviewDisplayMessage,
  showsOverviewInterruption,
} from './overviewLiveConversationTurn';
import type {
  ConversationSession,
  ConversationSessionOptions,
} from './conversationSessionTypes';

/** Preserve the attached lease and use ordinary live message IDs from submission to settlement.
 * The photo writer remains display-only storage: no pixels or photo turns enter model history. */
export function createConversationDirectPhotoRetention(
  options: ConversationSessionOptions,
  live: {
    find: (id: number) => ConversationSession | undefined;
    update: (id: number, change: Partial<ConversationSession>) => void;
    nextId: () => number;
  },
  active: (id: number) => boolean,
) {
  return (sessionId: number) => {
    const lease = options.retention?.activeLease(sessionId);
    const write = options.writeDirectPhotoReply;
    if (
      !active(sessionId) ||
      !lease ||
      !write ||
      !options.readSavedHistoryDisplay
    )
      return null;
    const current = () => {
      const latest = options.retention?.activeLease(sessionId);
      const session = live.find(sessionId);
      return Boolean(
        active(sessionId) &&
        session &&
        !session.quarantined &&
        !session.restoring &&
        !session.restoreFailed &&
        !session.leaseRefreshRequired &&
        latest?.id === lease.id &&
        latest.version === lease.version,
      );
    };
    const id = createConversationDurableIdentity().replace(
      'conversation:',
      'photo-reply:',
    );
    let pendingId: number | undefined;
    let replyId: number | undefined;
    let authoredCaption: string | undefined;
    let submittedAt: string | undefined;
    let writing = false;
    let saved = false;
    let answerCreatedAt: string | undefined;
    const ownsPending = () =>
      live
        .find(sessionId)
        ?.currentDisplayMessages?.some(
          message => message.id === pendingId && message.deliveryPending,
        ) === true;

    return {
      id,
      current,
      hasPending: ownsPending,
      start(prompt: string, draftRevision: number | undefined) {
        if (!current() || pendingId !== undefined) return false;
        const session = live.find(sessionId)!;
        if (
          session.draft !== prompt ||
          session.draftEditRevision !== draftRevision
        )
          return false;
        // Publish the pending row and consume precisely its own editor revision
        // in one session update. The next draft is never part of this delivery.
        authoredCaption = prompt;
        // The pending bubble and durable row must share the original submission instant.
        submittedAt = new Date().toISOString();
        pendingId = live.nextId();
        replyId = live.nextId();
        live.update(sessionId, {
          ...(prompt
            ? conversationSessionErrorState.editDraft(session, '')
            : {}),
          ...(session.errorSurface ? { error: '' } : {}),
          currentDisplayMessages: [
            ...(session.currentDisplayMessages ?? []),
            {
              id: pendingId,
              role: 'user',
              content: prompt,
              delivery: { submittedAt },
              deliveryPending: true,
              directPhotoTurnId: id,
              photoAttached: true,
            },
          ],
        });
        return true;
      },
      activate() {
        if (!current() || !ownsPending() || pendingId === undefined)
          return false;
        const session = live.find(sessionId);
        // Supersede any earlier Overview bubble so a later failure or Stop
        // cannot resurface an answer from an older request.
        const prior =
          session &&
          latestOverviewDisplayMessage({
            messages: session.messages,
            currentDisplayMessages: session.currentDisplayMessages?.filter(
              message => message.id !== pendingId,
            ),
          });
        live.update(sessionId, {
          directPhotoActivityId: pendingId,
          ...(prior &&
          (prior.overviewPlainFinal || showsOverviewInterruption(prior))
            ? { dismissedOverviewPlainFinalId: prior.id }
            : {}),
        });
        return true;
      },
      cancel() {
        const session = live.find(sessionId);
        // A running write decides whether this row is answered or removed.
        if (writing || !session || !ownsPending()) return;
        live.update(sessionId, {
          ...(session.directPhotoActivityId === pendingId
            ? { directPhotoActivityId: undefined }
            : {}),
          currentDisplayMessages: session.currentDisplayMessages?.filter(
            message => message.id !== pendingId,
          ),
        });
      },
      /** Resolves to true once the answer is stored, whatever happened since. A
       * refused attempt stored nothing, and may be repeated with the same id. */
      async commit(
        /** The reply, with the sources of facts a tool returned in this turn. */
        reply: {
          readonly text: string;
          readonly citations?: readonly EvidenceReference[];
          readonly mediaSources?: import('../aiFeatures/integration/conversationMediaToolSource').MediaSources;
          readonly mediaConsentCurrent?: () => boolean;
        },
        admitted: () => boolean,
        keepCaption = false,
        photoCount?: number,
      ) {
        const { text, citations } = reply;
        const ownsReply = () =>
          current() &&
          ownsPending() &&
          admitted() &&
          reply.mediaConsentCurrent?.() !== false;
        if (writing || saved || !ownsReply()) return false;
        writing = true;
        answerCreatedAt ??= new Date().toISOString();
        try {
          await write(
            lease.id,
            lease.version,
            {
              id,
              createdAt: answerCreatedAt,
              submittedAt,
              photoCount,
              sources: reply.mediaSources,
              text,
              ...(keepCaption && authoredCaption !== undefined
                ? { authoredCaption }
                : {}),
            },
            ownsReply,
          );
          saved = true;
        } finally {
          writing = false;
        }
        const session = live.find(sessionId);
        // Removed data stays removed; the row itself is already settled.
        if (!session || session.quarantined || !ownsPending()) return true;
        // Complete the profile activity and publish the exact plain reply together.
        live.update(sessionId, {
          ...(session.directPhotoActivityId === pendingId
            ? { directPhotoActivityId: undefined }
            : {}),
          currentDisplayMessages: [
            ...(session.currentDisplayMessages ?? []).map(message =>
              message.id === pendingId
                ? { ...message, deliveryPending: undefined }
                : message,
            ),
            {
              id: replyId!,
              role: 'assistant',
              content: text,
              answerCreatedAt,
              directPhotoTurnId: id,
              directPhotoReply: true,
              overviewPlainFinal: true,
              ...(citations?.length ? { citations } : {}),
            },
          ],
        });
        return true;
      },
      async storeCommittedPhoto(
        images: readonly string[],
        admitted: () => boolean,
      ) {
        // Reply settlement completes first. A retired lease can discard the
        // optional file without undoing the committed text or restoring its draft.
        const ownsStoredReply = () => current() && admitted();
        if (!options.storeDirectPhoto || !ownsStoredReply()) return;
        const stored = await options
          .storeDirectPhoto(lease, id, images, ownsStoredReply)
          .catch(() => false);
        // The exact committed row can be considered for a protected read
        // once an attempt ends. A lost native ack is not proof of missing bytes.
        if (!current()) return;
        const outcome =
          stored === true && ownsStoredReply()
            ? { directPhotoStorageSettled: true as const }
            : { directPhotoStorageUnconfirmed: true as const };
        const session = live.find(sessionId)!;
        live.update(sessionId, {
          currentDisplayMessages: session.currentDisplayMessages?.map(
            message =>
              message.id === pendingId &&
              message.directPhotoTurnId === id &&
              !message.deliveryPending
                ? { ...message, ...outcome }
                : message,
          ),
        });
      },
    };
  };
}
