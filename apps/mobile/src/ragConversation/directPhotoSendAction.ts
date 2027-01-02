import { t } from '../i18n';

/** One Send of a photo message, from the press until its answer is shown. It
 * knows how far the Send came, and so what may still end it and whether its
 * message goes back to the composer. */
export function createDirectPhotoSendAction(input: {
  readonly owns: (controller: AbortController) => boolean;
  /** Puts the message back. False when there is no composer to return it to. */
  readonly giveBack: (
    returns: boolean,
    notice?: string,
    restoreDraft?: boolean,
    keepsPhotos?: boolean,
  ) => boolean;
  /** Says that the transfer was stopped when its message could not return. */
  readonly showInterruption: () => void;
}) {
  const controller = new AbortController();
  let stage: 'preparing' | 'sent' | 'answered' = 'preparing';
  let returns = false;
  let notice: string | undefined;
  let keepsPhotos = true;
  let saving = false;
  let returned = false;
  let restoreDraft = () => true;
  const giveBack = () => {
    returned ||= input.giveBack(returns, notice, restoreDraft(), keepsPhotos);
    return returned;
  };
  controller.signal.addEventListener(
    'abort',
    () => {
      // Only the end of a running write tells whether the answer is stored.
      if (!saving) giveBack();
    },
    { once: true },
  );
  return {
    controller,
    owns: () => !controller.signal.aborted && input.owns(controller),
    /** Only an untouched cleared draft in the same conversation may return. */
    preserveDraft(untouched: () => boolean) {
      restoreDraft = untouched;
    },
    /** The request was handed to the transport and may have left the phone. */
    handedOver: () => stage !== 'preparing',
    answered: () => stage === 'answered',
    sent() {
      stage = 'sent';
    },
    answer() {
      stage = 'answered';
      // Storage can still refuse the reply, but the photo itself has already
      // been sent. An abort during its write must not restore that photo.
      keepsPhotos = false;
    },
    /** The selection, account or consent changed: the message returns. */
    withdraw() {
      returns = true;
      // Explicit authority loss before a durable save returns the person's
      // original local input for manual retry, even if a reply had arrived.
      // A prior terminal failure or cancellation cannot renew that authority.
      if (!controller.signal.aborted && notice === undefined && !returned)
        keepsPhotos = true;
      controller.abort();
    },
    /** The app was left, the device locked or the background time ended. An
     * answer that already arrived is not lost by that and waits instead. */
    stop() {
      if (stage === 'answered' || controller.signal.aborted) return;
      returns = true;
      notice = t('ragConversation.photo.imageInterrupted');
      controller.abort();
      if (!returned) input.showInterruption();
    },
    /** The request failed where the composer could not show it. */
    fail(reason?: string, keepPhotos = true) {
      returns = true;
      notice = reason ?? t('ragConversation.photo.imageInterrupted');
      keepsPhotos = keepPhotos && stage !== 'answered';
      return giveBack();
    },
    /** Runs the one write of the answer. When the Send ended meanwhile and
     * nothing was stored, the message returns now. */
    async save(write: () => Promise<boolean>) {
      saving = true;
      let stored = false;
      try {
        stored = await write();
      } finally {
        saving = false;
        if (!stored && controller.signal.aborted) giveBack();
      }
      return stored;
    },
  };
}
export type DirectPhotoSendAction = ReturnType<
  typeof createDirectPhotoSendAction
>;
