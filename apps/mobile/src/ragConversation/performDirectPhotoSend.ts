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
import { preparePhotoTransfer } from './preparePhotoTransfer';
import { appReturned } from './conversationAppReturn';
import type { DirectPhotoSendAction } from './directPhotoSendAction';
import { appLeft, photoReplySave } from './photoReplySave';
import { sendReviewedDirectPhotoGroup } from './sendReviewedDirectPhotoGroup';
export type DirectPhotoComposerState = {
  images?: readonly string[];
  picking?: true;
  sending?: true;
  message?: string;
};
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
  const { action, images, publish, sessionId, ports, store } = input;
  const { current, visible, setState, retired } = input;
  const { controller, owns, withdraw } = action;
  const { signal } = controller;
  const submission = captureDirectPhotoPrompt(store, sessionId);
  const { prompt } = submission;
  const unavailable = t('ragConversation.photo.imageUnavailable');
  const refuse = (message: string) => setState({ images, message });
  const retain = store.retainDirectPhoto(sessionId);
  if (!retain) {
    refuse(unavailable);
    retired(controller);
    return;
  }
  const ownsPrompt = () => owns() && submission.current();
  let committed = false,
    enteredNative = false;
  const owner = acceptedPhotoPresentation(store.directPhotoDrafts);
  const adapter = conversationExecutionNative();
  const halt = () => (retain.current() ? action.stop() : controller.abort());
  let transfer: ReturnType<typeof owner.accept>;
  let lease: Awaited<ReturnType<typeof openAcceptedPhotoExecution>>;
  let stopWaiting: (() => void) | undefined;
  /** The composer cannot take a failure while the app is away or locked, so the
   * whole message returns with the text of that failure. */
  const failed = (message?: string, keepsPhotos = true) => {
    if ((appLeft() || store.directPhotoDrafts.paused()) && action.fail(message))
      return;
    setState({ ...(keepsPhotos && { images }), ...(message && { message }) });
  };
  let frame: DirectPhotoPresentation | undefined;
  const present: PublishDirectPhoto = event => {
    if (event && 'sessionId' in event && event.pending) frame = event;
    if (
      !transfer?.current() ||
      (event && 'sessionId' in event && !event.pending)
    )
      publish?.(event);
  };
  setState(publish ? { sending: true } : { images, sending: true });
  if (!ownsPrompt() || !submission.accept(retain.start)) {
    refuse(unavailable);
    retired(controller);
    return;
  }
  const presentation = beginDirectPhotoPresentation(
    publish ? present : undefined,
    signal,
    sessionId,
    retain.id,
    images,
  );
  // A locally accepted Send can be interrupted before a UIKit lease exists.
  // Record only its identity; the registry cannot admit or restart transport.
  const stopObservingUnleased = publish && owner.observeUnleased(controller);
  const stop = () => {
    if (!retain.current() || (!transfer && !action.answered() && !ownsPrompt()))
      controller.abort();
  };
  const unsubscribeOwner = store.subscribe(stop);
  signal.addEventListener('abort', retain.cancel, { once: true });
  try {
    const authorization = await ports.authorization();
    if (!ownsPrompt()) return halt();
    const delivery =
      authorization && conversationPhotoDelivery(authorization.selected);
    if (!authorization || delivery?.status !== 'supported') {
      refuse(
        delivery?.status === 'unavailable'
          ? unavailable
          : t('ragConversation.photo.imageUnsupported'),
      );
      return;
    }
    const grant = await ports.grant(
      authorization.selected,
      signal,
      images.length,
    );
    if (!authorization.current() || !delivery.current()) return withdraw();
    if (!ownsPrompt()) return halt();
    if (!grant || !grant.current()) {
      refuse(t('ragConversation.photo.imageSettingsRequired'));
      return;
    }
    const authorized = () =>
      authorization.current() && grant.current() && delivery.current();
    const requestOwner = () => retain.current() && authorized();
    // No notification has to come first: the reason is read where it ends.
    const end = () => (authorized() ? halt() : withdraw());
    const admitted = () =>
      !signal.aborted &&
      requestOwner() &&
      (action.answered() ||
        (transfer
          ? transfer.current() && lease?.current() === true
          : ownsPrompt()));
    // The app switcher does not end a Send. It starts its transfer in front.
    const untilFront = async () => {
      if (AppState.currentState === 'inactive' && adapter?.bridgeAvailable)
        await appReturned(adapter, signal);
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
      failed(
        result.status === 'unsupported' ||
          result.status === 'unavailable' ||
          (result.status === 'refused' && result.reason === 'provider')
          ? unavailable
          : undefined,
      );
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
