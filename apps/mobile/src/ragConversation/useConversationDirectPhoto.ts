import { pickDirectPhotoGroup } from './pickDirectPhotoGroup';
import { acceptedPhotoPresentation } from './acceptedPhotoPresentation';
import { performDirectPhotoSend } from './performDirectPhotoSend';
import { useCallback, useRef, useSyncExternalStore } from 'react';
import { t } from '../i18n';
import { conversationDirectPhotoPorts as native } from './conversationDirectPhotoPorts';
import {
  type DirectPhotoRelease,
  useDirectPhotoDraftLifecycle,
} from './useDirectPhotoDraftLifecycle';
import {
  createDirectPhotoSendAction,
  type DirectPhotoSendAction,
} from './directPhotoSendAction';
import { useDirectPhotoPublisher } from './DirectPhotoPresentationScope';
import { photoDraftWithdrawal, returnStoppedPhoto } from './unsentComposer';
import type {
  ConversationSession,
  ConversationSessions,
} from './conversationSessionTypes';
/** Idle pixels and an already-admitted outgoing photo have distinct app owners. */
export function useConversationDirectPhoto(
  session: ConversationSession,
  store: ConversationSessions,
  isEntryCurrent?: (() => boolean) & { routeOwnsDraft?: () => boolean },
  ports = native,
) {
  const publish = useDirectPhotoPublisher();
  const active = useRef<AbortController | null>(null);
  const sending = useRef<DirectPhotoSendAction | null>(null);
  const { continuous } = store;
  const owner = useRef(isEntryCurrent);
  owner.current = isEntryCurrent;
  const { id: sessionId } = session;
  const accepted = acceptedPhotoPresentation(store.directPhotoDrafts);
  const runningSession = useSyncExternalStore(
    accepted.subscribe,
    accepted.getRunning,
  );
  const acceptedHere = runningSession === sessionId;
  const interruption = useSyncExternalStore(
    accepted.subscribe,
    accepted.getInterruption,
  );
  const ownsDraftRoute = isEntryCurrent?.routeOwnsDraft ?? isEntryCurrent;
  const release = useCallback(
    (why: DirectPhotoRelease) => {
      const controller = active.current;
      const send =
        sending.current?.controller === controller ? sending.current : null;
      // Only a separately admitted lease can outlive the scene.
      const leased = accepted.getLeasedSession() === sessionId;
      if (why === 'suspended' && (!controller || leased || send)) return true;
      // A Send goes on behind another screen. Only another model, which also
      // replaces the composer, returns its message.
      const reselected = continuous && store.selectionUnchanged?.() === false;
      if (why === 'scene' && send && !leased && !reselected) return true;
      publish?.(null);
      if (!controller || leased) return false;
      active.current = null;
      if (
        send &&
        (why === 'scene' ||
          (why === 'retired' && photoDraftWithdrawal(store, sessionId)))
      )
        send.withdraw();
      else controller.abort();
      return false;
    },
    [accepted, continuous, publish, sessionId, store],
  );
  const {
    state,
    setState,
    mounted: visible,
    paused,
    discard,
  } = useDirectPhotoDraftLifecycle({
    owner: store.directPhotoDrafts,
    sessionId,
    routeVisible: ownsDraftRoute?.() ?? true,
    release,
  });
  /** A running Send keeps its conversation, whichever screen is open and
   * wherever the app is. */
  const current = (running = false) => {
    const snapshot = store.getSnapshot();
    const live = snapshot.sessions.find(item => item.id === sessionId);
    return (
      accepted.getLeasedSession() === null &&
      (running || accepted.getRunning() === null) &&
      (running ||
        (visible.current &&
          !paused.current &&
          (!owner.current || owner.current()))) &&
      snapshot.activeId === sessionId &&
      live?.id === sessionId &&
      !live.busy &&
      !live.preparingSend &&
      !live.restoring &&
      !live.restoreFailed &&
      !live.leaseRefreshRequired &&
      !live.modelSelectionPending &&
      !live.modelSelectionFailed &&
      !live.quarantined &&
      store.photoDrafts.get(sessionId).status === 'empty'
    );
  };
  const pick = async () => {
    if (active.current || !current()) return;
    const controller = new AbortController();
    active.current = controller;
    const owns = () =>
      active.current === controller && !controller.signal.aborted && current();
    accepted.clearInterruption(sessionId);
    const previous = state.images;
    setState({ picking: true });
    try {
      const images = await pickDirectPhotoGroup(ports.pick, previous);
      if (owns()) setState({ images });
    } catch {
      if (owns())
        setState({
          images: previous,
          message: t('ragConversation.photo.imageInvalid'),
        });
    } finally {
      if (active.current === controller) active.current = null;
    }
  };
  const send = async () => {
    if (!state.images || active.current) return;
    if (owner.current && !owner.current()) return;
    // A failed check of the model or the history is tried again by this Send.
    if (
      !paused.current &&
      !current() &&
      !(await store.confirmPhotoSend(sessionId))
    )
      return;
    const images = store.directPhotoDrafts.read(sessionId);
    if (!images) return;
    if (active.current) return;
    if (!current()) return store.refuseSend(sessionId);
    const action = createDirectPhotoSendAction({
      owns: controller => active.current === controller && current(true),
      giveBack(returns, notice, restoreDraft, keepsPhotos) {
        if (
          !returnStoppedPhoto(
            store,
            sessionId,
            images,
            returns,
            notice,
            restoreDraft,
            keepsPhotos,
          )
        )
          return false;
        // The composer owns the photos again; the ended Send must not clear them.
        active.current = null;
        accepted.clearInterruption(sessionId);
        // Another conversation may own them now, together with its own photos.
        setState({ images: store.directPhotoDrafts.read(sessionId) });
        return true;
      },
      showInterruption: () => accepted.showInterruption(sessionId),
    });
    active.current = action.controller;
    sending.current = action;
    await performDirectPhotoSend({
      action,
      images,
      publish,
      sessionId,
      ports,
      store,
      current,
      visible: () => visible.current && active.current === action.controller,
      setState: next => {
        if (visible.current && active.current === action.controller)
          setState(next);
      },
      retired: controller => {
        if (active.current === controller) active.current = null;
      },
    });
  };
  const display: typeof state = acceptedHere
    ? { sending: true }
    : interruption === sessionId
      ? { message: t('ragConversation.photo.imageInterrupted') }
      : state;
  return {
    available: ports.hasPicker(),
    state: display,
    pick: () => pick().catch(() => {}),
    send: () => send().catch(() => {}),
    removeAt(index: number) {
      if (active.current || !current() || !state.images?.[index]) return;
      const images = state.images.filter((_, item) => item !== index);
      setState({ images: images.length ? Object.freeze(images) : undefined });
    },
    remove() {
      if (accepted.stop(sessionId)) return;
      accepted.clearInterruption(sessionId);
      discard();
      active.current?.abort();
      active.current = null;
      setState({});
    },
  };
}
