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
import { openAcceptedPhotoExecution } from './openAcceptedPhotoExecution';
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
  action: {
    controller: AbortController;
    owns: () => boolean;
    /** Ends this Send for a change of its own authority; its message returns. */
    withdraw: () => void;
  };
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
  const { controller, owns, withdraw } = input.action;
  const { images, publish, sessionId, ports, store } = input;
  const { current, visible, setState, retired } = input;
  const submission = captureDirectPhotoPrompt(store, sessionId);
  const { prompt } = submission;
  const unavailable = t('ragConversation.photo.imageUnavailable');
  const retain = store.retainDirectPhoto(sessionId);
  if (!retain) {
    setState({ images, message: unavailable });
    retired(controller);
    return;
  }
  const ownsPrompt = () => owns() && submission.current();
  let committed = false,
    enteredNative = false;
  const owner = acceptedPhotoPresentation(store.directPhotoDrafts);
  let transfer: ReturnType<typeof owner.accept>;
  let lease: Awaited<ReturnType<typeof openAcceptedPhotoExecution>>;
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
    setState({ images, message: unavailable });
    retired(controller);
    return;
  }
  const presentation = beginDirectPhotoPresentation(
    publish ? present : undefined,
    controller.signal,
    sessionId,
    retain.id,
    images,
  );
  // A locally accepted Send can be interrupted before a UIKit lease exists.
  // Record only its identity; the registry cannot admit or restart transport.
  const stopObservingUnleased =
    publish && owner.observeUnleased(sessionId, controller);
  const stop = () => {
    if (!retain.current() || (!transfer && !ownsPrompt())) controller.abort();
  };
  const unsubscribeOwner = store.subscribe(stop);
  controller.signal.addEventListener('abort', retain.cancel, { once: true });
  try {
    const authorization = await ports.authorization();
    if (!ownsPrompt()) return;
    const delivery =
      authorization && conversationPhotoDelivery(authorization.selected);
    if (!authorization || delivery?.status !== 'supported') {
      setState({
        images,
        message:
          delivery?.status === 'unavailable'
            ? unavailable
            : t('ragConversation.photo.imageUnsupported'),
      });
      return;
    }
    const grant = await ports.grant(
      authorization.selected,
      controller.signal,
      images.length,
    );
    if (!ownsPrompt() || !authorization.current() || !delivery.current())
      return withdraw();
    if (!grant || !grant.current()) {
      setState({
        images,
        message: t('ragConversation.photo.imageSettingsRequired'),
      });
      return;
    }
    const authorized = () =>
      authorization.current() && grant.current() && delivery.current();
    const requestOwner = () => retain.current() && authorized();
    // No notification has to come first: the reason is read where it ends.
    const end = () => (authorized() ? controller.abort() : withdraw());
    const admitted = () =>
      requestOwner() &&
      (transfer
        ? transfer.current() && lease?.current() === true
        : ownsPrompt());
    const result = await sendReviewedDirectPhotoGroup({
      mediaTools: store.mediaTools,
      authorization,
      grant,
      images,
      prompt,
      controller,
      withdraw,
      admitted,
      backgroundCurrent: () =>
        transfer?.current() === true && lease?.current() === true,
      async prepare() {
        const adapter = publish ? conversationExecutionNative() : undefined;
        if (publish)
          lease = await openAcceptedPhotoExecution({
            adapter,
            requestId: retain.id,
            signal: controller.signal,
            foregroundOwner: () => ownsPrompt() && requestOwner(),
            requestOwner,
            interrupt(reason) {
              if (!committed && reason !== 'protected-data')
                owner.interrupt(controller);
              if (!controller.signal.aborted) controller.abort();
            },
          });
        // If a single photo acquired a lease, require fresh native protection proof.
        if (images.length === 1 && adapter?.bridgeAvailable) {
          const safe = lease
            ? await lease.recheck()
            : await adapter.protectedDataAvailable().catch(() => false);
          if (
            safe !== true ||
            AppState.currentState !== 'active' ||
            (adapter.currentPhase && adapter.currentPhase() !== 'active')
          ) {
            controller.abort();
            return false;
          }
        }
        return ownsPrompt() && requestOwner() && (!lease || lease.current());
      },
      atNativeStart() {
        const sessionCanStart = () =>
          ownsPrompt() &&
          requestOwner() &&
          AppState.currentState !== 'inactive' &&
          AppState.currentState !== 'background' &&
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
        if (admitted() && retain.activate()) return admitted();
        end();
        return false;
      },
    });
    if (!admitted()) return end();
    if (result.status === 'answer') {
      if (transfer && !(await lease?.recheck())) return end();
      committed =
        !images.some(image => result.text.includes(image)) &&
        (await retain
          .commit(
            result,
            admitted,
            grant.retainAuthoredCaption === true &&
              !images.some(image => prompt.includes(image)),
            images.length,
          )
          .catch(() => false));
      if (!admitted()) return end();
      unsubscribeOwner();
      if (committed) {
        presentation?.complete();
        await retain.storeCommittedPhoto(images, admitted).catch(() => {});
        if (!admitted()) return;
      }
      setState(
        committed
          ? {}
          : { message: t('ragConversation.photo.imageReplyNotSaved') },
      );
    } else {
      setState({
        images,
        ...(result.status === 'unsupported' ||
        result.status === 'unavailable' ||
        (result.status === 'refused' && result.reason === 'provider')
          ? { message: unavailable }
          : {}),
      });
    }
  } catch {
    if (owns()) setState({ images, message: unavailable });
  } finally {
    unsubscribeOwner();
    controller.signal.removeEventListener('abort', retain.cancel);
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
    if (visible() && (controller.signal.aborted || !current())) setState({});
    retired(controller);
  }
}
