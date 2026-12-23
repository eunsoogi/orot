import { NativeEventEmitter } from 'react-native';
import type { LiveSaveOutcome } from './liveSaveCatalog';
import { heardCallAnswers, type CallAnswerTarget } from './heardCallAnswer';
import {
  newestStoredAnswer,
  type LiveConversation,
} from './liveGeneratedTargets';
import { parseObservedVoiceCaptions } from './observedVoiceCaptions';
import { createVoiceEventSubscriber } from './voiceNativeEvents';
import { optionalVoiceRealtimeModule } from './voiceRealtimeModule';

/** What the saves of one call must remember until that call ends. */
export type LiveCallSaves = Readonly<{
  /** Originals whose write has no receipt. Never write them again. */
  uncertain: Set<string>;
  /** The most recent answer at a save request. Read it once for every save
   * the user asks for, so the words around that save never become an answer. */
  answerAtRequest(): Promise<CallAnswerTarget>;
  /** Start one save. Call the returned function when it ended without a result
   * on the call: only this side knows whether an interrupted save was stored,
   * and native tells the model nothing else about it. */
  begin(challengeId: string): (outcome: LiveSaveOutcome) => void;
  /** End this observation together with the call's own subscription. */
  closeWith(detach: () => void): () => void;
}>;

/** Observe one call from before it opens. The text of an answer comes only from
 * the captions native keeps for the whole call, whatever the display missed.
 * Native reports audio in every app state, so an answer whose text is missing
 * is still known to exist and an older one never takes its place. */
export function observeLiveCallSaves(
  callId: string,
  conversation: LiveConversation | undefined,
): LiveCallSaves {
  const uncertain = new Set<string>();
  const module = optionalVoiceRealtimeModule();
  // Without the call's events nothing proves that the assistant was silent.
  if (!module)
    return {
      uncertain,
      answerAtRequest: async () => ({ kind: 'unknown' }),
      begin: () => () => {},
      closeWith: detach => detach,
    };
  const select = heardCallAnswers();
  let spoke = false;
  let storedAtSpeech: string | undefined;
  const heard = () => {
    spoke = true;
    storedAtSpeech = newestStoredAnswer(conversation);
  };
  const started = new Set<string>();
  const report = (challengeId: string, outcome: LiveSaveOutcome) =>
    module.reportLiveCommonConversationSave?.(callId, challengeId, outcome);
  const subscribe = createVoiceEventSubscriber(new NativeEventEmitter(module));
  const closes = [
    subscribe('VoiceRealtimeState', event => {
      if (event.callId === callId && event.phase === 'speaking') heard();
    }),
    subscribe('VoiceRealtimeTranscript', event => {
      if (event.callId === callId && event.role === 'assistant') heard();
    }),
    subscribe('VoiceRealtimeCommonToolCancelled', event => {
      // A cancelled request cannot start any more, so nothing was saved for one
      // that did not. Native ignores this for a request that was not a save.
      const { challengeId } = event;
      if (
        event.callId === callId &&
        typeof challengeId === 'string' &&
        !started.has(challengeId)
      )
        report(challengeId, 'not_saved');
    }),
  ];
  return {
    uncertain,
    begin(challengeId) {
      started.add(challengeId);
      return outcome => report(challengeId, outcome);
    },
    async answerAtRequest() {
      const captions = parseObservedVoiceCaptions(
        await Promise.resolve(module.readLiveCallCaptions?.(callId)).catch(
          () => undefined,
        ),
        callId,
      );
      const target = select(captions, spoke);
      const stored = newestStoredAnswer(conversation);
      // An answer the conversation stored after the last speech is newer.
      return spoke && stored !== undefined && stored !== storedAtSpeech
        ? { kind: 'stored' }
        : target;
    },
    closeWith: detach => () => {
      closes.forEach(close => close());
      detach();
    },
  };
}
