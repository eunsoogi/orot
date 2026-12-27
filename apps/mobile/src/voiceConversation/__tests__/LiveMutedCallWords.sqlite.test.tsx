import { liveSpokenSaveCall } from '../testSupport/liveSpokenSaveCall';
import { act, screen } from '@testing-library/react-native';
import { DeviceEventEmitter } from 'react-native';
import { t } from '../../i18n';
import {
  emitFakeLiveCaption,
  emitFakeLiveSystemCall,
} from '../testSupport/fakeLiveCommonEvents';
import { press } from '../testSupport/liveSaveInterruptions';

test('words of the assistant during a mute are on the screen in their order', () =>
  liveSpokenSaveCall(async call => {
    call.native.resumeRealtimeCall.mockResolvedValue(undefined);
    const say = (text: string) =>
      act(async () => emitFakeLiveCaption(call.callId, 'assistant', text));
    /** Exactly one line of the assistant, with all of this text. */
    const expectLine = (text: string) => {
      expect(screen.getByText(text, { exact: false })).toBeVisible();
      expect(screen.getAllByText(/먼저/).length).toBe(1);
    };
    await act(async () => emitFakeLiveSystemCall(call.callId, true));
    await call.say('질문');
    await say('먼저 ');
    await press('voice-call-mute');
    await say('먼저 드시지 마세요. ');
    expectLine('먼저 드시지 마세요.');
    // The call itself still shows as muted.
    expect(screen.getByText(t('ragConversation.voice.muted'))).toBeVisible();
    await press('voice-call-resume');
    await act(async () =>
      DeviceEventEmitter.emit('VoiceRealtimeState', {
        callId: call.callId,
        phase: 'listening',
      }),
    );
    await say('먼저 드시지 마세요. 확인하세요.');
    expectLine('먼저 드시지 마세요. 확인하세요.');
    expect(call.native.stopRealtimeCall).not.toHaveBeenCalled();
  }));
