import { pairRows } from '../../../test-support/pairRows';
import {
  away,
  connected,
  expectEnded,
  leave,
  move,
  nativeEnds,
  type Step,
} from '../testSupport/liveCallEndings';
import { act, screen } from '@testing-library/react-native';
import { t } from '../../i18n';
import { notifyLocalDataCleared } from '../../storage/localDataClearEvents';
import {
  callScreen,
  closedCall,
  mutedCall,
} from '../testSupport/endedCallText';
import { press } from '../testSupport/liveSaveInterruptions';
import { mockServices } from '../testSupport/mockLiveSaveServices';
import { liveSpokenSaveCall } from '../testSupport/liveSpokenSaveCall';

const connecting: Record<string, Step> = {
  'the app goes to the background': call => leave(call, 'background'),
  'native ends it, then the app goes to the background': async call => {
    await nativeEnds(call);
    await leave(call, 'background');
  },
  'the app goes to the background, then native ends it': async call => {
    await leave(call, 'background');
    await nativeEnds(call);
  },
  'the screen renders while inactive': async call => {
    await leave(call, 'inactive');
    await call.rerender();
  },
  'the person presses mute': () => press('voice-call-mute'),
};

test.each(Object.keys(connecting))('a connecting call ends: %s', name =>
  liveSpokenSaveCall(async call => {
    expect(
      screen.getByText(t('ragConversation.voice.authorizing')),
    ).toBeVisible();
    await connecting[name]!(call);
    await expectEnded(call);
    expect(call.native.stopRealtimeCall).toHaveBeenCalledTimes(1);
  }),
);

const byThePerson: Record<string, Step> = {
  'the consent is withdrawn': call => act(async () => call.withdrawConsent()),
  'the voice settings change': () =>
    act(async () => {
      for (const changed of [...mockServices.settingsListeners]) changed();
    }),
  'local data is cleared': () => act(async () => notifyLocalDataCleared()),
};

test.each(pairRows(Object.keys(byThePerson), [true, false]))(
  'the call screen closes without a text: %s, muted %s',
  (name, isMuted) =>
    connected(isMuted, async call => {
      await byThePerson[name]!(call);
      await call.rerender();
      expect(callScreen()).toEqual(closedCall);
    }),
);

test('a start without the consent asks for it', () =>
  connected(false, async call => {
    await act(async () => call.withdrawConsent());
    await press('conversation-voice-control');
    expect(callScreen()).toEqual({ ...closedCall, texts: ['consent'] });
    expect(call.native.openLiveCall).toHaveBeenCalledTimes(1);
  }));

test('a start that the person leaves does not ask for a consent', () =>
  connected(false, async call => {
    await press('voice-call-end');
    await act(async () => {
      // The app is left before the consent check answers.
      const pressed = press('conversation-voice-control');
      call.transition('inactive');
      await pressed;
    });
    await move(call, 'active');
    expect(callScreen()).toEqual(closedCall);
    expect(call.native.openLiveCall).toHaveBeenCalledTimes(1);
  }));

test.each(away)('a muted call that nothing ends stays muted: %s', phase =>
  connected(true, async (call, line) => {
    expect(callScreen()).toEqual(mutedCall);
    await leave(call, phase);
    await act(async () => call.lock());
    await call.rerender();
    expect(callScreen()).toEqual(mutedCall);
    await move(call, 'active');
    expect(callScreen()).toEqual(mutedCall);
    line();
    expect(call.native.stopRealtimeCall).not.toHaveBeenCalled();
  }),
);
