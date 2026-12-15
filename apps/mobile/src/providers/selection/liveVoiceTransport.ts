import { nativeLiveVoice } from '../../voiceConversation/nativeRealtimeVoice';
import { liveModel } from '../../voiceSettings/liveVoicePreferences';
import { loadLiveCallSettings } from '../../voiceSettings/liveVoicePreferencesKeychain';
import type { VoiceSettings } from '../../voiceSettings/voiceSettingsTypes';

/** Bind the audio adapter and its credential reader as one unit. Neither a
 * catalog row nor a text provider grants access to the microphone or tools. */
export interface LiveVoiceTransport {
  readonly model: typeof liveModel;
  readonly create: typeof nativeLiveVoice;
  readonly credentials: typeof loadLiveCallSettings;
}

export const appLiveVoiceTransport: LiveVoiceTransport = Object.freeze({
  model: liveModel,
  create: nativeLiveVoice,
  credentials: loadLiveCallSettings,
});

/** Only the existing Live API route has a binding. The native factory can
 * still report unavailability after selection, without trying legacy audio. */
export function bindLiveVoiceTransport(
  selection: Pick<VoiceSettings, 'mode' | 'model'>,
  port: LiveVoiceTransport | null = appLiveVoiceTransport,
): LiveVoiceTransport | undefined {
  if (selection.mode === 'openai-api' && port && selection.model === port.model)
    return port;
}
