import { bindSentRequestProtection } from '../encounterReview/localEncounterProtection';
import { conversationExecutionNative } from './conversationExecutionNative';
import type { ConversationSessions } from './conversationSessions';
import { displayedVisitQuestionsBookmarkTarget } from './visitQuestionsBookmarkTarget';

/** Proof that the device stayed unlocked during one step of a save. */
export type VisitQuestionsProtection = Readonly<{
  /** False after a lock that came since this step began. */
  intact: () => boolean;
  /** Asks the device itself. Only a clear yes counts. */
  confirm: () => Promise<boolean>;
}>;

export type BoundVisitQuestionsBookmark = Readonly<{
  artifactId: string;
  displayed: string;
  lease: Readonly<{ id: string; version: number }>;
  current: () => boolean;
  /** The displayed questions are still the same, even after the request stopped. */
  sameTarget: () => boolean;
  protection: () => VisitQuestionsProtection;
  captureLinkAdmission: () => Promise<
    | import('../storage/visitQuestionsLinkBookmark').CapturedVisitQuestionsLinkAdmission
    | undefined
  >;
}>;

/** Capture a pre-send device-only Visit link admission. A lock ends only the
 * step of the save that it interrupts, never a save that waits: each step
 * proves the protected data again. */
export function prepareSemanticVisitQuestionsBookmark(
  store: ConversationSessions,
  sessionId: number,
  lease: Readonly<{ id: string; version: number }>,
  visit: Readonly<{ artifactId: string; displayed: string }>,
  ownerCurrent: () => boolean,
) {
  type DeviceModule =
    typeof import('../storage/ordinaryConversationMemoryDeviceOwner');
  let admissionPromise: ReturnType<
    BoundVisitQuestionsBookmark['captureLinkAdmission']
  >;
  try {
    admissionPromise = (
      require('../storage/ordinaryConversationMemoryDeviceOwner') as DeviceModule
    ).visitQuestionsLinkMemoryDeviceOwner
      .captureAdmission()
      .catch(() => undefined);
  } catch {
    admissionPromise = Promise.resolve(undefined);
  }
  return {
    bind(signal: AbortSignal) {
      const stillVisible = () => {
        // The sent request owns these questions. A photo for the next draft
        // does not change the original the model was asked to keep.
        if (!ownerCurrent()) return false;
        const session = store
          .getSnapshot()
          .sessions.find(row => row.id === sessionId);
        const lastAssistant = session?.messages
          .filter(message => message.role === 'assistant')
          .at(-1);
        return Boolean(
          lastAssistant &&
          !lastAssistant.savedHistoryDisplayOnly &&
          lastAssistant.retainedTurnId === visit.artifactId &&
          displayedVisitQuestionsBookmarkTarget(lastAssistant) ===
            visit.displayed,
        );
      };
      if (!stillVisible()) return;
      const native = conversationExecutionNative();
      let disposed = false;
      let locks = 0;
      const stopNative = native?.subscribe(event => {
        if (event.kind === 'protectedData' && !event.available) locks += 1;
      });
      const sameTarget = () => !disposed && stillVisible();
      const bookmark: BoundVisitQuestionsBookmark = {
        ...visit,
        lease,
        current: () => !signal.aborted && sameTarget(),
        sameTarget,
        captureLinkAdmission: () => admissionPromise,
        protection() {
          const started = locks;
          const intact = () => sameTarget() && locks === started;
          // The native generation changes with every lock, so it is bound per step.
          const generationCheck = bindSentRequestProtection();
          return {
            intact,
            async confirm() {
              if (!intact() || native?.bridgeAvailable !== true) return false;
              try {
                return (
                  (await native.protectedDataAvailable()) === true &&
                  (!generationCheck || (await generationCheck())) &&
                  intact()
                );
              } catch {
                return false;
              }
            },
          };
        },
      };
      const dispose = () => {
        disposed = true;
        stopNative?.();
      };
      return { bookmark, dispose };
    },
  };
}
