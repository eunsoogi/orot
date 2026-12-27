import { mockKeychain } from '../../apiKey/testSupport/mockApiKeychain';
import { streamKey } from '../../apiKey/testSupport/syntheticApiKeyStream';
import { localVoiceModel } from '../../../voiceSettings/voiceModels';

/** Connects a synthetic API account for each test through the real credential
 * store. Import this before the store so its Keychain stand-in is registered. */
export function connectResponsesAccount() {
  beforeEach(() => {
    mockKeychain.items.clear();
    mockKeychain.items.set('com.orot.mobile.voice-settings.v1', {
      account: 'voice-settings',
      password: JSON.stringify({
        mode: 'local',
        model: localVoiceModel,
        apiKey: streamKey,
        credentialEpoch: 'a'.repeat(64),
      }),
    });
  });
  afterEach(() => mockKeychain.items.clear());
}
