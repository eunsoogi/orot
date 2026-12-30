import { AppState } from 'react-native';
import { conversationExecutionNative } from './conversationExecutionNative';
import { createConversationPhotoImageSend } from '../aiFeatures/integration/sendConversationPhotoImage';
import type { conversationDirectPhotoPorts } from './conversationDirectPhotoPorts';
import { appLeft } from './photoReplySave';

type Ports = typeof conversationDirectPhotoPorts;

/** Own the exact consent decision and revoke any late native start on replacement. */
export function sendReviewedDirectPhotoGroup(input: {
  readonly authorization: NonNullable<
    Awaited<ReturnType<Ports['authorization']>>
  >;
  readonly grant: NonNullable<Awaited<ReturnType<Ports['grant']>>>;
  readonly images: readonly string[];
  readonly prompt: string;
  readonly signal: AbortSignal;
  /** Ends the transfer because the selection, account or consent changed. */
  readonly withdraw: () => void;
  /** Ends the Send because the protection of its photos is not proved. */
  readonly stop: () => void;
  /** Waits while the person is away from the app. */
  readonly untilFront: () => Promise<void>;
  readonly admitted: () => boolean;
  readonly prepare: () => boolean | Promise<boolean>;
  readonly atNativeStart: () => boolean;
  /** The typed turn's tools; used only by a port that has tool turns. */
  readonly mediaTools?: import('./directPhotoSessionOptions').DirectPhotoSessionOptions['mediaTools'];
}) {
  const {
    authorization,
    grant,
    images,
    prompt,
    withdraw,
    stop,
    untilFront,
    admitted,
    prepare,
    atNativeStart,
    mediaTools,
  } = input;
  const protection =
    images.length > 1 ? conversationExecutionNative() : undefined;
  const active = () =>
    images.length === 1 ||
    (AppState.currentState === 'active' &&
      protection?.bridgeAvailable === true);
  const confirmProtection = async () => {
    for (;;) {
      await untilFront();
      if (images.length === 1) return true;
      let available = false;
      try {
        available = (await protection?.protectedDataAvailable()) === true;
      } catch {
        // Unknown protection has the same terminal effect as explicit loss.
      }
      if (available && active()) return true;
      // The person left again during the check, so it starts again on return.
      if (input.signal.aborted || !protection?.bridgeAvailable || !appLeft())
        break;
    }
    stop();
    return false;
  };
  return createConversationPhotoImageSend({
    selected: authorization.selected,
    jpegBase64s: images,
    prompt,
    ...(mediaTools && {
      tools: (signal: AbortSignal, toolTurns: boolean) =>
        mediaTools({ selected: authorization.selected, signal, toolTurns }),
    }),
    signal: input.signal,
    isCurrent: () => admitted(),
    // Transfer the scene owner only at the synchronous handoff to the
    // existing exact sender, never across a pending protection probe.
    beforeNativeStart: () =>
      active() && admitted() && atNativeStart() && active() && admitted(),
    subscribeInvalidation(listener) {
      const revoke = () => {
        withdraw();
        listener();
      };
      const stopOwner = authorization.subscribe(revoke);
      const stopGrant = grant.subscribe(revoke);
      return () => {
        stopOwner();
        stopGrant();
      };
    },
    // The exact Settings image grant is the only consent for a stock photo send.
    confirm: async (_decision, signal) => {
      if (!grant.current() || !(await confirmProtection())) return false;
      if (
        signal.aborted ||
        !admitted() ||
        !(await confirmProtection()) ||
        signal.aborted ||
        !admitted() ||
        !active()
      )
        return false;
      // Opening the optional lease awaited native work. No new delivery may
      // start from a stale lock/phase witness, even if a lease was granted.
      return (
        (await prepare()) &&
        active() &&
        (await confirmProtection()) &&
        !signal.aborted &&
        admitted() &&
        active()
      );
    },
  })();
}
