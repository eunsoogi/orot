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
  action: { controller: AbortController; owns: () => boolean };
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
  const { controller, owns } = input.action;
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
  const removePending = () => retain.cancel();
  controller.signal.addEventListener('abort', removePending, { once: true });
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
    if (!ownsPrompt() || !authorization.current() || !delivery.current()) {
      controller.abort();
      return;
    }
    if (!grant || !grant.current()) {
      setState({
        images,
        message: t('ragConversation.photo.imageSettingsRequired'),
      });
      return;
    }
    const requestOwner = () =>
      retain.current() &&
      authorization.current() &&
      grant.current() &&
      delivery.current();
    const admitted = () =>
      requestOwner() &&
      (transfer
        ? transfer.current() && lease?.current() === true
        : ownsPrompt());
    const mediaTools = store.mediaTools;
    const result = await sendReviewedDirectPhotoGroup({
      ...(mediaTools
        ? {
            tools: (signal: AbortSignal, toolTurns: boolean) =>
              mediaTools({
                selected: authorization.selected,
                signal,
                toolTurns,
              }),
          }
        : {}),
      authorization,
      grant,
      images,
      prompt,
      controller,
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
          controller.abort();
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
        controller.abort();
        return false;
      },
    });
    if (!admitted()) {
      controller.abort();
      return;
    }
    if (result.status === 'answer') {
      if (transfer && !(await lease?.recheck())) return controller.abort();
      committed =
        !images.some(image => result.text.includes(image)) &&
        (await retain
          .commit(
            result.text,
            admitted,
            grant.retainAuthoredCaption === true &&
              !images.some(image => prompt.includes(image)),
            images.length,
            result.citations,
          )
          .catch(() => false));
      if (!admitted()) return controller.abort();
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
    controller.signal.removeEventListener('abort', removePending);
    if (!committed) removePending();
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
