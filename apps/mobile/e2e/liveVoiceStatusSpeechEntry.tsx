import { useState } from 'react';
import { AppRegistry } from 'react-native';
import { name as appName } from '../app.json';
import { SavedVoiceCallIdentity } from '../src/voiceConversation/VoiceCallIdentity';
import { VoiceConversationScreen } from '../src/voiceConversation/VoiceConversationScreen';
import { voiceStatus } from '../src/voiceConversation/voiceStatus';
import type { VoiceState } from '../src/voiceConversation/voiceTurn';

/** Use the real expanded Live accessibility tree without a microphone, provider, or diagnostic focus targets. */
export function LiveVoiceStatusSpeechEntry() {
  const [visible, setVisible] = useState(true);
  const [phase, setPhase] = useState<VoiceState['phase']>('listening');
  const identity = (compact: boolean) => (
    <SavedVoiceCallIdentity
      compact={compact}
      value={{ avatar: 'star', name: '합성 도우미' }}
    />
  );

  return (
    <VoiceConversationScreen
      visible={visible}
      fixedLiveLayout
      supportedOrientations={['landscape-left', 'landscape-right']}
      manualFinish={false}
      pipeline={null}
      phase={phase}
      status={voiceStatus(
        false,
        false,
        false,
        { phase, identity: null },
        { manualFinish: false },
      )}
      identity={identity}
      onEnd={() => setVisible(false)}
      onMute={() => setPhase('stopped')}
      onResume={() => setPhase('listening')}
      onFinish={() => {}}
    />
  );
}

AppRegistry.registerComponent(appName, () => LiveVoiceStatusSpeechEntry);
