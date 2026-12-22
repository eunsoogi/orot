import { bindLocalProtectedDataGeneration } from '../encounterReview/localEncounterProtection';
import { conversationExecutionNative } from './conversationExecutionNative';
import type { ConversationSessions } from './conversationSessions';
import { displayedVisitQuestionsBookmarkTarget } from './visitQuestionsBookmarkTarget';

export type BoundVisitQuestionsBookmark = Readonly<{
  artifactId: string;
  displayed: string;
  lease: Readonly<{ id: string; version: number }>;
  current: () => boolean;
  confirmProtected: () => Promise<boolean>;
  captureLinkAdmission: () => Promise<
    | import('../storage/visitQuestionsLinkBookmark').CapturedVisitQuestionsLinkAdmission
    | undefined
  >;
}>;

/** Capture a pre-send device-only Visit link admission and bind native
 * protected-data retirement so lock or backgrounding cancels pending saves. A
 * call keeps its question through an app switch and proves the foreground
 * itself, so only a lock retires the link there. */
export function prepareSemanticVisitQuestionsBookmark(
  store: ConversationSessions,
  sessionId: number,
  lease: Readonly<{ id: string; version: number }>,
  visit: Readonly<{ artifactId: string; displayed: string }>,
  ownerCurrent: () => boolean,
  keepThroughAppSwitch = false,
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
        if (
          !ownerCurrent() ||
          store.photoDrafts.get(sessionId).status !== 'empty'
        )
          return false;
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
      const generationCheck = bindLocalProtectedDataGeneration();
      let protectionLost = false;
      let stopNative: (() => void) | undefined;
      const retire = () => {
        protectionLost = true;
        stopNative?.();
        stopNative = undefined;
      };
      stopNative = native?.subscribe(event => {
        if (
          (event.kind === 'protectedData' && !event.available) ||
          (event.kind === 'phase' && !keepThroughAppSwitch)
        )
          retire();
      });
      const bookmark: BoundVisitQuestionsBookmark = {
        ...visit,
        lease,
        current: () => !signal.aborted && !protectionLost && stillVisible(),
        captureLinkAdmission: () => admissionPromise,
        confirmProtected: async () => {
          if (
            protectionLost ||
            signal.aborted ||
            !stillVisible() ||
            native?.bridgeAvailable !== true
          )
            return false;
          try {
            if ((await native.protectedDataAvailable()) !== true) {
              retire();
              return false;
            }
            if (generationCheck && !(await generationCheck())) {
              retire();
              return false;
            }
          } catch {
            retire();
            return false;
          }
          return !protectionLost && !signal.aborted && stillVisible();
        },
      };
      return { bookmark, dispose: retire };
    },
  };
}
