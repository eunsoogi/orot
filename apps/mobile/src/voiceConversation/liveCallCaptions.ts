import { parseObservedVoiceCaptions } from './observedVoiceCaptions';
import { optionalVoiceRealtimeModule } from './voiceRealtimeModule';

/** The captions that native has kept so far for an open call, whatever the
 * display missed. Undefined when there are none or they cannot be read. */
export async function readLiveCallCaptions(callId: string) {
  return parseObservedVoiceCaptions(
    await Promise.resolve(
      optionalVoiceRealtimeModule()?.readLiveCallCaptions?.(callId),
    ).catch(() => undefined),
    callId,
  );
}
