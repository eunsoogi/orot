import { AppState } from 'react-native';
import { conversationPhotoDelivery } from '../aiFeatures/integration/conversationModelPhotoInput';
import { t } from '../i18n';
import { captureDirectPhotoPrompt } from './captureDirectPhotoPrompt';
import {
  beginDirectPhotoPresentation,
  type DirectPhotoPresentation,
  type PublishDirectPhoto,
} from './directPhotoPresentation';
import { acceptedPhotoPresentation } from './acceptedPhotoPresentation';
import type { conversationDirectPhotoPorts } from './conversationDirectPhotoPorts';
import type { ConversationSessions } from './conversationSessionTypes';
import { conversationExecutionNative } from './conversationExecutionNative';
import type { openAcceptedPhotoExecution } from './openAcceptedPhotoExecution';
import { personReturned } from './personReturned';
import { preparePhotoTransfer } from './preparePhotoTransfer';
import { appReturned } from './conversationAppReturn';
import type { DirectPhotoSendAction } from './directPhotoSendAction';
import { appLeft, photoReplySave } from './photoReplySave';
import type { DirectPhotoComposerState } from './useDirectPhotoDraftLifecycle';
import { sendReviewedDirectPhotoGroup } from './sendReviewedDirectPhotoGroup';
import { directPhotoFailureCopy } from './directPhotoFailureCopy';
import { cancelPhotoOnLostOwner } from './unsentComposer';
/** The settings/transport contract is unchanged. A positively admitted short
 * lease may own exactly one pending outgoing row independent of tab mounting. */
export async function performDirectPhotoSend(input: {
  action: DirectPhotoSendAction;
  images: readonly string[];
  publish?: PublishDirectPhoto;
  sessionId: number;
  ports: typeof conversationDirectPhotoPorts;
  store: ConversationSessions;
  current: () => boolean;
  visible: () => boolean;
  setState: (state: DirectPhotoComposerState) => void;
  retired: (controller: AbortController) => void;
}) {
  const { action, images, publish, sessionId, ports, store, ...view } = input;
  const { current, visible, setState, retired } = view;
  const { controller, owns, withdraw } = action;
  const { signal } = controller;
  const submission = captureDirectPhotoPrompt(store, sessionId);
  action.preserveDraft(submission.untouched);
  const { prompt } = submission;
  const unavailable = t('ragConversation.photo.imageUnavailable');
  const refuse = () => {
    setState({ images, ...(!store.continuous && { message: unavailable }) });
    if (store.continuous) store.refuseSend(sessionId, unavailable);
    retired(controller);
  };
  const retain = store.retainDirectPhoto(sessionId);
  if (!retain) return refuse();
  const ownsPrompt = () => owns() && submission.current();
  let committed = false,
    enteredNative = false;
  const owner = acceptedPhotoPresentation(store.directPhotoDrafts);
  const adapter = conversationExecutionNative();
  const halt = () => (retain.current() ? action.stop() : controller.abort());
  let transfer: ReturnType<typeof owner.accept>,
    lease: Awaited<ReturnType<typeof openAcceptedPhotoExecution>>,
    stopWaiting: (() => void) | undefined,
    frame: DirectPhotoPresentation | undefined;
  /** The draft owner can return a failed send after the composer unmounts. */
  const failed = (message?: string, keepsPhotos = true) => {
    const paused = appLeft() || store.directPhotoDrafts.paused();
    const handed = action.handedOver();
    if ((paused || handed || !visible()) && action.fail(message, keepsPhotos))
      return;
    setState({
      ...(keepsPhotos && { images }),
      ...(message && !store.continuous && { message }),
    });
    const surface = handed ? 'acceptedPhotoFailure' : 'composerPreflight';
    if (store.continuous && message)
      store.refuseSend(sessionId, message, surface);
  };
  const present: PublishDirectPhoto = event => {
    if (event && 'sessionId' in event && event.pending) frame = event;
    if (
      !transfer?.current() ||
      (event && 'sessionId' in event && !event.pending)
    )
      publish?.(event);
  };
  setState(publish ? { sending: true } : { images, sending: true });
  if (!ownsPrompt() || !submission.accept(retain.start)) return refuse();
  const presentation = beginDirectPhotoPresentation(
    publish ? present : undefined,
    signal,
    sessionId,
    retain.id,
    images,
  );
  // Keep unleased preview while running so return redraws progress without lease authority.
  const stopObservingUnleased =
    publish && owner.observeUnleased(controller, sessionId, frame);
  const stop = cancelPhotoOnLostOwner(
    input,
    retain.current,
    () => !transfer && !action.answered() && !ownsPrompt(),
  );
  const unsubscribeOwner = store.subscribe(stop);
  signal.addEventListener('abort', retain.cancel, { once: true });
  try {
    const authorization = await ports.authorization();
    if (!ownsPrompt()) return halt();
    const delivery =
      authorization && conversationPhotoDelivery(authorization.selected);
    if (!authorization || delivery?.status !== 'supported')
      return failed(
        delivery?.status === 'unavailable'
          ? unavailable
          : t('ragConversation.photo.imageUnsupported'),
      );
    const grant = await ports.grant(
      authorization.selected,
      signal,
      images.length,
    );
    if (!authorization.current() || !delivery.current()) return withdraw();
    if (!ownsPrompt()) return halt();
    if (!grant || !grant.current())
      return failed(t('ragConversation.photo.imageSettingsRequired'));
    const authorized = () =>
      authorization.current() && grant.current() && delivery.current();
    const requestOwner = () => retain.current() && authorized();
    const end = () => (authorized() ? halt() : withdraw());
    const admitted = () =>
      !signal.aborted &&
      requestOwner() &&
      (action.answered() ||
        (transfer
          ? transfer.current() && lease?.current() === true
          : ownsPrompt()));
    // Leaving the app does not end a Send. It starts its transfer in front.
    const untilFront = async () => {
      if (appLeft() && adapter?.bridgeAvailable)
        await appReturned(adapter, signal);
      await personReturned(store.directPhotoDrafts, signal);
    };
    const result = await sendReviewedDirectPhotoGroup({
      mediaTools: store.mediaTools,
      authorization,
      grant,
      images,
      prompt,
      signal,
      withdraw,
      stop: halt,
      untilFront,
      admitted,
      async prepare() {
        const ready =
          !publish ||
          (await preparePhotoTransfer({
            adapter,
            single: images.length === 1,
            untilFront,
            opened: next => (lease = next),
            requestId: retain.id,
            signal,
            foregroundOwner: () => ownsPrompt() && requestOwner(),
            requestOwner,
            handedOver: action.handedOver,
            interrupt: halt,
          }));
        if (!ready) halt();
        return (
          ready && ownsPrompt() && requestOwner() && lease?.current() !== false
        );
      },
      atNativeStart() {
        const sessionCanStart = () =>
          ownsPrompt() &&
          requestOwner() &&
          !appLeft() &&
          (!lease || (AppState.currentState === 'active' && lease.current()));
        if (!sessionCanStart() || !retain.hasPending()) {
          end();
          return false;
        }
        enteredNative = true;
        if (lease?.current() && frame) {
          transfer = owner.accept(frame, controller);
          if (transfer) {
            stopObservingUnleased?.();
            publish?.({ retireRequestId: retain.id });
          } else lease.close();
        }
        if (admitted() && retain.activate()) {
          action.sent();
          return admitted();
        }
        end();
        return false;
      },
    });
    if (!admitted()) return end();
    if (result.status === 'answer') {
      action.answer();
      const save = photoReplySave({ execution: adapter, lease, signal });
      stopWaiting = save.close;
      const keepCaption =
        grant.retainAuthoredCaption === true &&
        !images.some(image => prompt.includes(image));
      committed =
        !images.some(image => result.text.includes(image)) &&
        (await save.write(allowed =>
          action.save(() =>
            retain.commit(
              result,
              () => allowed() && admitted(),
              keepCaption,
              images.length,
            ),
          ),
        ));
      if (!committed) {
        if (!admitted()) return end();
        return failed(t('ragConversation.photo.imageReplyNotSaved'), false);
      }
      unsubscribeOwner();
      presentation?.complete();
      if (await save.ready())
        await retain.storeCommittedPhoto(images, save.allowed).catch(() => {});
      setState({});
    } else {
      failed(directPhotoFailureCopy(result, unavailable));
    }
  } catch {
    if (owns()) failed(unavailable);
  } finally {
    unsubscribeOwner();
    stopWaiting?.();
    signal.removeEventListener('abort', retain.cancel);
    if (!committed) retain.cancel();
    stopObservingUnleased?.();
    transfer?.close();
    lease?.close();
    if (
      !committed &&
      ((!enteredNative && retain.current()) ||
        (current() && AppState.currentState === 'active'))
    )
      submission.restore();
    presentation?.dispose(true);
    if (visible() && (signal.aborted || !current())) setState({});
    retired(controller);
  }
}
