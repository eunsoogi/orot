import { NativeEventEmitter } from 'react-native';
import { createVoiceEventSubscriber } from './voiceNativeEvents';
import { optionalVoiceRealtimeModule } from './voiceRealtimeModule';

/** What the saves of one call must remember until that call ends. */
export type LiveCallSaves = Readonly<{
  /** Originals whose write has no receipt. Never write them again. */
  uncertain: Set<string>;
  /** Whether the assistant has spoken on this call, even if interrupted. */
  assistantSpoke(): boolean;
  /** End this observation together with the call's own subscription. */
  closeWith(detach: () => void): () => void;
}>;

/** Observe one call from before it opens. The first audio of an answer counts:
 * from then on "this answer" means speech, which has no stored original.
 * Native reports audio in every app state, but captions only in front, so a
 * caption alone also counts and a missing one never hides an answer. */
export function observeLiveCallSaves(callId: string): LiveCallSaves {
  const uncertain = new Set<string>();
  const module = optionalVoiceRealtimeModule();
  // Without the call's events nothing proves that the assistant was silent.
  if (!module)
    return {
      uncertain,
      assistantSpoke: () => true,
      closeWith: detach => detach,
    };
  let spoke = false;
  const subscribe = createVoiceEventSubscriber(new NativeEventEmitter(module));
  const closes = [
    subscribe('VoiceRealtimeState', event => {
      if (event.callId === callId && event.phase === 'speaking') spoke = true;
    }),
    subscribe('VoiceRealtimeTranscript', event => {
      if (event.callId === callId && event.role === 'assistant') spoke = true;
    }),
  ];
  return {
    uncertain,
    assistantSpoke: () => spoke,
    closeWith: detach => () => {
      closes.forEach(close => close());
      detach();
    },
  };
}
