import { Platform } from 'react-native';
import { installNativeModule } from '../../../test-support/installNativeModule';
import { fakeLiveCommonNative } from './fakeLiveCommonNative';

/** The native end of synthetic calls. Only the latest request is current, as in
 * native: `begin` names it. */
export function installFakeLiveNative() {
  const bridge = fakeLiveCommonNative();
  let challenge = '';
  bridge.isLiveCommonConversationToolCurrent.mockImplementation(
    (_call, _session, _delegation, _response, id) => id === challenge,
  );
  const priorPlatform = Object.getOwnPropertyDescriptor(Platform, 'OS')!;
  const removeBridge = installNativeModule('VoiceRealtimeModule', bridge);
  Object.defineProperty(Platform, 'OS', { configurable: true, value: 'ios' });
  return {
    bridge,
    begin: (next: string) => (challenge = next),
    remove() {
      removeBridge();
      Object.defineProperty(Platform, 'OS', priorPlatform);
    },
  };
}
