import { t } from '../i18n';
import { conversationComposerDisabled } from './conversationComposerDisabled';
import { conversationSessionErrorState } from './conversationSessionErrorState';
import { joinedDrafts, returnHeldDraft } from './heldConversationDraft';
import type { SelectionOrigin } from './conversationSelectionReady';
import type { createDirectPhotoDraftOwner } from './directPhotoDraftOwner';
import type {
  ConversationSession,
  ConversationSessionOptions,
  ConversationSnapshot,
} from './conversationSessionTypes';

type Handover = {
  readonly from: number;
  /** Set when the app leaves the foreground: a return must not send. */
  expired: boolean;
  /** Text already waiting in the current conversation; it is never sent or lost. */
  held?: string;
  readonly stopWatching: () => void;
};

/** A notification can show an earlier stored conversation, while every new
 * message belongs to the current one. This owner moves the unsent composer,
 * text and photos together, and lets the current conversation's own composer
 * send it once. It reads only local conversation identity, never the model,
 * and it writes nothing to storage. */
export function createEarlierConversationSend(
  input: {
    store: {
      getSnapshot(): ConversationSnapshot;
      subscribe(listener: () => void): () => void;
      directPhotoDrafts: ReturnType<typeof createDirectPhotoDraftOwner>;
    };
    options: ConversationSessionOptions;
    update: (id: number, change: Partial<ConversationSession>) => void;
  },
  /** Confirms the selected model and shows its conversation. */
  showCurrent: () => Promise<void>,
  /** Stops that confirmation before it changes the shown conversation. */
  stopConfirming: () => void,
) {
  const { store, update } = input;
  const { continuousSession, retention } = input.options;
  const photos = store.directPhotoDrafts;
  let currentDurableId: string | undefined;
  let handover: Handover | undefined;
  // Conversations whose composer still holds a message that was not sent.
  const unsent = new Set<number>();
  const find = (id: number) =>
    store.getSnapshot().sessions.find(session => session.id === id);
  const refuse = (
    id: number,
    message = t('ragConversation.preflight.failed'),
  ) => {
    unsent.add(id);
    update(id, { error: message, errorSurface: 'composerPreflight' });
  };
  const close = () => {
    handover?.stopWatching();
    handover = undefined;
  };
  // Until a selection is confirmed, the ordinary text send confirms it.
  const showsCurrent = (id: number) =>
    currentDurableId === undefined ||
    retention?.activeLease(id)?.id === currentDurableId;

  /** Take a message being sent, or one whose send was refused, to the
   * conversation about to be shown. The change is also returned because a newly
   * attached target is not published yet. */
  const move = (from: number, to: number, sending: boolean) => {
    const source = find(from);
    const refused = unsent.delete(from);
    // Any other change of conversation leaves a draft where it was typed.
    if (!source || from === to || !(sending || refused)) return {};
    photos.move(from, to);
    const own = find(to);
    // Only the text typed with this Send may go out, even beside a lone photo.
    const moving = handover?.from === from ? handover : undefined;
    if (moving) moving.held = own?.draft;
    if (!source.draft && !moving?.held) return {};
    if (sending && !moving) unsent.add(to);
    const change = {
      ...conversationSessionErrorState.editDraft(
        own,
        moving ? source.draft : joinedDrafts(own?.draft ?? '', source.draft),
      ),
      // A send whose attachment cannot follow stops here, visibly.
      ...(sending && !moving
        ? {
            error: t('ragConversation.preflight.failed'),
            errorSurface: 'composerPreflight' as const,
          }
        : {}),
    };
    update(from, conversationSessionErrorState.editDraft(source, ''));
    update(to, change);
    return change;
  };

  return {
    /** Record the confirmed current conversation. Only the person changes
     * which one is shown, so a return to the app may leave another one there.
     * One whose sources were deleted still gives way to the current one. */
    keepsShown(id: number, durableId: string, origin?: SelectionOrigin) {
      currentDurableId = durableId;
      const session = find(id);
      return Boolean(
        origin === 'return' &&
        retention?.activeLease(id) &&
        !showsCurrent(id) &&
        // A page that was still loading has shown nothing to keep.
        session?.savedHistoryDisplay &&
        !session.leaseRefreshRequired &&
        !session.quarantined,
      );
    },
    /** The step that runs right before the app replaces the shown conversation. */
    leaving(
      from: number,
      origin?: SelectionOrigin,
      navigation?: { adopt(id: number): void },
    ) {
      return (to: number) => {
        navigation?.adopt(to);
        return move(from, to, origin === 'send');
      };
    },
    stop(id: number) {
      if (handover?.from !== id) return;
      close();
      stopConfirming();
      update(id, { preparingSend: false });
    },
    reset() {
      close();
      unsent.clear();
      currentDurableId = undefined;
    },
    actions: {
      /** True when this Send belongs to the current conversation instead of the
       * one shown. The caller must then not send it itself. */
      sendInCurrentConversation(id: number, routeCurrent?: () => boolean) {
        const session = find(id);
        if (
          !session ||
          session.busy ||
          session.preparingSend ||
          store.getSnapshot().activeId !== id ||
          !retention?.activeLease(id) ||
          // A photo send has no model check of its own.
          (showsCurrent(id) &&
            !(
              photos.read(id) &&
              (session.modelSelectionFailed ||
                (continuousSession && currentDurableId === undefined))
            )) ||
          (!session.draft.trim() && !photos.read(id))
        )
          return false;
        close();
        const own: Handover = {
          from: id,
          expired: false,
          stopWatching: photos.interrupt(
            () => {},
            () => {
              own.expired = true;
            },
          ),
        };
        handover = own;
        update(id, { preparingSend: true, error: '' });
        showCurrent()
          .catch(() => {})
          .finally(() => {
            if (handover !== own) return;
            update(id, { preparingSend: false });
            const { activeId } = store.getSnapshot();
            // A composer that is gone by now must not send on a later visit.
            if (
              routeCurrent?.() !== false &&
              showsCurrent(activeId) &&
              !find(activeId)?.modelSelectionFailed
            )
              return update(activeId, { carriedSend: true });
            close();
            refuse(activeId);
          })
          .catch(() => {});
        return true;
      },
      /** The mounted composer of the current conversation sends exactly once,
       * through the same action its own Send button would take. */
      finishCarriedSend(
        id: number,
        composer: {
          readonly current: boolean;
          readonly photo: boolean;
          readonly send: () => void;
          readonly steer?: () => void;
        },
      ) {
        const own = handover;
        const session = find(id);
        if (!session?.carriedSend) return;
        update(id, { carriedSend: undefined });
        if (!own) return;
        close();
        const steered = session.busy;
        const working = () => {
          const live = find(id);
          return Boolean(
            steered
              ? live?.steeringSubmitting
              : live?.preparingSend ||
                  live?.busy ||
                  live?.currentDisplayMessages?.some(
                    message => message.deliveryPending,
                  ),
          );
        };
        if (own.expired || !composer.current) refuse(id);
        else if (steered) {
          // While an answer is running, Send adds to it; a photo cannot.
          if (composer.photo)
            refuse(id, t('ragConversation.photo.imageUnavailable'));
          else if (composer.steer && session.steeringAvailable)
            composer.steer();
          else update(id, { steeringError: true });
        } else if (conversationComposerDisabled(session, true)) refuse(id);
        else {
          composer.send();
          if (!working() && !find(id)?.error) refuse(id);
        }
        returnHeldDraft(input, id, own.held, working);
      },
    },
  };
}
