import { useEffect, useRef, useState } from 'react';
import {
  AppRegistry,
  NativeModules,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { name as appName } from '../app.json';
import { liveModel } from '../src/voiceSettings/liveVoicePreferences';
import type { NativeRealtimeVoice } from '../src/voiceConversation/nativeRealtimeVoiceTypes';
import { createRealtimeVoiceSession } from '../src/voiceConversation/realtimeVoiceSession';
import { SavedVoiceCallIdentity } from '../src/voiceConversation/VoiceCallIdentity';
import { VoiceConversationScreen } from '../src/voiceConversation/VoiceConversationScreen';
import type { FixedVoiceCallLayoutReader } from '../src/voiceConversation/useFixedVoiceCallFrame';
import { voiceStatus } from '../src/voiceConversation/voiceStatus';
import { initialVoiceState } from '../src/voiceConversation/voiceTurn';

function syntheticConnection(
  openGate: () => Promise<void>,
  opened: () => void,
) {
  let callId: string | undefined;
  let stateListener: Parameters<NativeRealtimeVoice['onState']>[0] | undefined;
  const native: NativeRealtimeVoice = {
    async open(id) {
      await openGate();
      callId = id;
      opened();
    },
    async stop() {
      callId = undefined;
    },
    async pause() {},
    async resume() {},
    async interrupt() {},
    onState(listener) {
      stateListener = listener;
      return () => {
        stateListener = undefined;
      };
    },
    onTranscript: () => () => {},
    onInterrupted: () => () => {},
  };
  return {
    native,
    listen() {
      if (callId) stateListener?.(callId, 'listening');
    },
  };
}

/** Mount the production Live modal with an isolated session and saved-identity presentation. */
export function LiveVoiceGeometryEntry({
  openGate = immediateOpen,
  longTranscript = false,
}: {
  openGate?: () => Promise<void>;
  longTranscript?: boolean;
}) {
  const [openReady, setOpenReady] = useState(false);
  const [connection] = useState(() =>
    syntheticConnection(openGate, () => setOpenReady(true)),
  );
  const [state, setState] = useState(initialVoiceState);
  const [visible, setVisible] = useState(true);
  const [receipt, setReceipt] = useState('{}');
  const step = useRef(0);
  const transcriptObservation = useRef(0);
  const layoutReader = useRef<FixedVoiceCallLayoutReader>(null);
  const session = useRef<ReturnType<typeof createRealtimeVoiceSession> | null>(
    null,
  );
  useEffect(() => {
    let mounted = true;
    const owner = createRealtimeVoiceSession({
      native: connection.native,
      model: liveModel,
      liveAudioOnly: true,
      sessionId: 1,
      credentials: async () => ({
        model: liveModel,
        apiKey: 'synthetic',
        preferences: { schema: 1, language: 'ko', voice: 'noeul' },
      }),
      isCurrent: () => true,
      changed: value => {
        if (mounted) setState(value);
      },
      transcript: () => {},
    });
    session.current = owner;
    owner.start();
    return () => {
      mounted = false;
      session.current = null;
      owner.dispose();
    };
  }, [connection]);

  // The transcript diagnostic enters listening through the open synthetic session.
  useEffect(() => {
    if (longTranscript && openReady) connection.listen();
  }, [connection, longTranscript, openReady]);

  async function touchIdentity() {
    // The transcript case takes fresh UIKit readings without advancing connection state.
    if (longTranscript) {
      if (state.phase !== 'listening') return;
      transcriptObservation.current += 1;
      await captureGeometry(transcriptObservation.current);
      return;
    }
    // Attach the test action inside the modal without adding a row or changing its center axis.
    if (step.current === 1 && state.phase === 'authorizing' && openReady) {
      connection.listen();
      step.current = 2;
      return;
    }
    const expected = step.current === 0 ? 'authorizing' : 'listening';
    if (state.phase !== expected || step.current === 3) return;
    step.current += 1;
    await captureGeometry();
  }

  async function captureGeometry(observation?: number) {
    try {
      const geometry: unknown =
        await NativeModules.OrotTestControl.navigationSnapshot();
      setReceipt(
        JSON.stringify({
          phase: state.phase,
          observation,
          geometry,
          reactLayout:
            observation === undefined ? undefined : layoutReader.current?.(),
        }),
      );
    } catch {
      setReceipt(
        JSON.stringify({
          phase: state.phase,
          observation,
          error: 'unavailable',
        }),
      );
    }
  }

  function renderIdentity(compact: boolean) {
    return (
      <View onTouchEnd={touchIdentity}>
        <SavedVoiceCallIdentity
          compact={compact}
          value={{ avatar: 'star', name: 'Synthetic Live assistant' }}
        />
        <Text
          accessible
          accessibilityLabel={receipt}
          pointerEvents="none"
          style={styles.receipt}
          testID="live-voice-geometry-receipt"
        >
          Receipt
        </Text>
        <Text
          accessible
          accessibilityLabel={openReady ? 'ready' : 'pending'}
          pointerEvents="none"
          style={styles.receipt}
          testID="live-voice-open-readiness"
        >
          Connection readiness
        </Text>
      </View>
    );
  }

  return (
    <VoiceConversationScreen
      visible={visible}
      fixedLiveLayout
      fixedLayoutReader={longTranscript ? layoutReader : undefined}
      // Fabric defaults to portrait on phones if the modal has no orientation mask.
      supportedOrientations={['landscape-left', 'landscape-right']}
      manualFinish={false}
      pipeline={null}
      phase={state.phase}
      status={voiceStatus(false, false, false, state, { manualFinish: false })}
      transcript={
        longTranscript && state.phase === 'listening' ? syntheticTranscript : []
      }
      audioOwnerId={state.identity?.turnId}
      identity={renderIdentity}
      onEnd={() => {
        session.current?.stop(true);
        setVisible(false);
      }}
      onMute={() => session.current?.mute()}
      onResume={() => session.current?.resume()}
      onFinish={() => {}}
    />
  );
}

const styles = StyleSheet.create({
  receipt: { position: 'absolute', width: 1, height: 1, fontSize: 1 },
});

// Long endpoint text exercises natural wrapping before and after independently scrolling the transcript.
const longTranscriptSuffix =
  'The complete passage should remain visible when this transcript row wraps onto several lines at accessibility text sizes.';
const syntheticTranscript = Array.from({ length: 12 }, (_, index) => ({
  id: `synthetic-${index}`,
  role: 'user' as const,
  text: `Synthetic transcript line ${index + 1} with readable content${index === 0 || index === 11 ? `. ${longTranscriptSuffix}` : ''}`,
}));

// The fixture can hold opening to prove that listening cannot overtake it.
async function immediateOpen() {}

// Match the probe router's legacy and TurboModule launch settings paths.
AppRegistry.registerComponent(appName, () => () => (
  <LiveVoiceGeometryEntry
    longTranscript={
      (
        NativeModules.SettingsManager?.settings ??
        NativeModules.SettingsManager?.getConstants?.()?.settings
      )?.OROT_LIVE_LONG_TRANSCRIPT === 'YES'
    }
  />
));
