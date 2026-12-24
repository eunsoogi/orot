import { liveSpokenSaveCall } from '../testSupport/liveSpokenSaveCall';
import { act, screen, waitFor } from '@testing-library/react-native';
import { DeviceEventEmitter, type AppStateStatus } from 'react-native';
import { conversationToolIds as ids } from '../../conversationTools/conversationToolDeclarations';
import { t } from '../../i18n';
import { notifyLocalDataCleared } from '../../storage/localDataClearEvents';
import {
  emitFakeLiveCaption,
  emitFakeLiveSystemCall,
} from '../testSupport/fakeLiveCommonEvents';
import { press } from '../testSupport/liveSaveInterruptions';
import { mockServices } from '../testSupport/mockLiveSaveServices';

type Call = Parameters<Parameters<typeof liveSpokenSaveCall>[0]>[0];
const answer = 'Synthetic answer before the mute';
const statement = '저는 매일 아침에 삼십 분씩 걸어요.';
const muted = t('ragConversation.voice.muted');
const failed = t('ragConversation.voice.error');

const emit = (event: string, { callId }: Call) =>
  act(async () => DeviceEventEmitter.emit(event, { callId }));
const interrupted = (call: Call) => emit('VoiceRealtimeInterrupted', call);
const move = (call: Call, phase: AppStateStatus) =>
  act(async () => call.transition(phase));
type Away = 'inactive' | 'background';
const away: Away[] = ['inactive', 'background'];
/** iOS reports inactive on the way to the background. */
async function leave(call: Call, phase: Away) {
  await move(call, 'inactive');
  if (phase === 'background') await move(call, phase);
}
const emitListening = ({ callId }: Call) =>
  act(async () =>
    DeviceEventEmitter.emit('VoiceRealtimeState', {
      callId,
      phase: 'listening',
    }),
  );
/** Native activated the system call, as it does for every call that opens. */
const activate = (call: Call, active = true) =>
  act(async () => emitFakeLiveSystemCall(call.callId, active));

/** A call in front with one line on screen. */
async function answered(run: (call: Call, line: () => void) => Promise<void>) {
  await liveSpokenSaveCall(async call => {
    call.native.resumeRealtimeCall.mockResolvedValue(undefined);
    await activate(call);
    await call.say('질문');
    await act(async () =>
      emitFakeLiveCaption(call.callId, 'assistant', answer),
    );
    const lines = screen.getAllByTestId('voice-transcript-line');
    await run(call, () =>
      expect(screen.getAllByTestId('voice-transcript-line')).toEqual(lines),
    );
  });
}

async function mute(call: Call) {
  await press('voice-call-mute');
  expect(await screen.findByTestId('voice-call-resume')).toBeTruthy();
  expect(call.native.pauseRealtimeCall).toHaveBeenCalledTimes(1);
}

/** Still one connected muted call, and its button still opens the microphone. */
async function expectKept(call: Call, line: () => void) {
  line();
  expect(screen.getByText(muted)).toBeVisible();
  expect(call.native.stopRealtimeCall).not.toHaveBeenCalled();
  await press('voice-call-resume');
  expect(call.native.resumeRealtimeCall).toHaveBeenCalledWith(call.callId);
  await call.say('다음 질문', 'observed-2');
  expect(
    screen.getByText(t('ragConversation.voice.listeningAutomatically')),
  ).toBeVisible();
  expect(call.native.stopRealtimeCall).not.toHaveBeenCalled();
  expect(call.native.openLiveCall).toHaveBeenCalledTimes(1);
}

function expectEnded(call: Call, line: () => void, text: string) {
  line();
  expect(screen.getByText(text)).toBeVisible();
  expect(screen.queryByTestId('voice-call-resume')).toBeNull();
  expect(call.native.stopRealtimeCall).toHaveBeenCalledTimes(1);
}

test.each(away)('a muted call stays while the app is %s', phase =>
  answered(async (call, line) => {
    await mute(call);
    for (let trip = 0; trip < 2; trip++) {
      await leave(call, phase);
      await call.rerender();
      line();
      expect(screen.getByText(muted)).toBeVisible();
      await move(call, 'active');
    }
    await expectKept(call, line);
  }),
);

test('words of the assistant during a mute are on the screen in their order', () =>
  answered(async call => {
    const say = (text: string) =>
      act(async () => emitFakeLiveCaption(call.callId, 'assistant', text));
    await say('먼저 ');
    await mute(call);
    await say('먼저 드시지 마세요. ');
    expect(
      screen.getByText('먼저 드시지 마세요.', { exact: false }),
    ).toBeVisible();
    // The call itself still shows as muted.
    expect(screen.getByText(muted)).toBeVisible();
    await press('voice-call-resume');
    await emitListening(call);
    await say('먼저 드시지 마세요. 확인하세요.');
    expect(
      screen.getByText('먼저 드시지 마세요. 확인하세요.', { exact: false }),
    ).toBeVisible();
    expect(screen.getAllByText(/먼저/)).toHaveLength(1);
  }));

test.each(away)('a mute from the system call screen keeps a call: %s', phase =>
  answered(async (call, line) => {
    await leave(call, phase);
    await emit('VoiceRealtimePaused', call);
    await call.rerender();
    await move(call, 'active');
    await expectKept(call, line);
  }),
);

test.each(away)('a tool asked for while muted does not run: %s', phase =>
  answered(async call => {
    const ask = async (challenge: string) => {
      await call.say(`${statement} 이거 기억해 줘`, 'observed-' + challenge);
      await call.ask(ids.currentStatement, { statement }, challenge);
    };
    await mute(call);
    await leave(call, phase);
    await ask('while-away');
    await move(call, 'active');
    expect(screen.queryByTestId('voice-action-save')).toBeNull();
    expect(call.results()).toEqual([]);
    await press('voice-call-resume');
    await ask('after-the-mute');
    await call.confirmation(statement);
  }),
);

test.each(away)('a call whose mute was lifted stays: %s', phase =>
  answered(async (call, line) => {
    call.native.pauseRealtimeCall.mockResolvedValue(undefined);
    for (let round = 0; round < 3; round++) {
      await press('voice-call-mute');
      await press('voice-call-resume');
      await emitListening(call);
    }
    await leave(call, phase);
    await call.rerender();
    await move(call, 'active');
    line();
    expect(call.native.stopRealtimeCall).not.toHaveBeenCalled();
    expect(call.native.resumeRealtimeCall).toHaveBeenCalledTimes(3);
    expect(screen.getByTestId('voice-call-mute')).toBeTruthy();
  }),
);

test.each(away)('a muted call that native ends shows no error: %s', phase =>
  answered(async (call, line) => {
    await mute(call);
    await leave(call, phase);
    await interrupted(call);
    await move(call, 'active');
    expectEnded(call, line, muted);
  }),
);

test.each(away)('a call that is not muted ends with an error: %s', phase =>
  answered(async (call, line) => {
    await leave(call, phase);
    await interrupted(call);
    await move(call, 'active');
    expectEnded(call, line, failed);
  }),
);

test.each([true, false])(
  'a call without its system call ends when the app is left: muted %s',
  isMuted =>
    answered(async call => {
      if (isMuted) await mute(call);
      await activate(call, false);
      await move(call, 'inactive');
      expect(call.native.stopRealtimeCall).toHaveBeenCalledTimes(1);
    }),
);

test('the texts of a mute do not say that the microphone is off', () => {
  expect(
    (['mute', 'muted', 'resume'] as const).map(key =>
      t(`ragConversation.voice.${key}`),
    ),
  ).toEqual([
    '음소거',
    '음소거 중이에요. 내 목소리는 전달되지 않아요.',
    '음소거 해제',
  ]);
});

test('a connection lost in front of the person is still an error', () =>
  answered(async (call, line) => {
    await mute(call);
    await interrupted(call);
    expectEnded(call, line, failed);
  }));

const endings: Record<string, (call: Call) => Promise<unknown>> = {
  'the person ends it': () => press('voice-call-end'),
  'the voice settings change': () =>
    act(async () => {
      for (const changed of [...mockServices.settingsListeners]) changed();
    }),
  'another model is selected in the settings': call => call.rerender(2),
  'the consent is withdrawn': call => act(async () => call.withdrawConsent()),
  'local data is cleared': () => act(async () => notifyLocalDataCleared()),
};

test.each(
  Object.keys(endings).flatMap(name =>
    away.map(phase => [name, phase] as const),
  ),
)('a muted call ends for good: %s, %s', (ending, phase) =>
  answered(async call => {
    const { stopRealtimeCall, closeLiveCall } = call.native;
    const ended = () => [
      stopRealtimeCall.mock.calls.length,
      closeLiveCall.mock.calls.length,
    ];
    // Only the person's own end lets the service close the call in order.
    const once = ending === 'the person ends it' ? [0, 1] : [1, 0];
    await mute(call);
    await leave(call, phase);
    expect(ended()).toEqual([0, 0]);
    await endings[ending]!(call);
    expect(ended()).toEqual(once);
    await move(call, 'active');
    // The call screen is gone, so nothing there can open the microphone.
    expect(screen.queryByTestId('voice-call-resume')).toBeNull();
    expect(screen.queryByTestId('voice-transcript-line')).toBeNull();
    expect(ended()).toEqual(once);
    expect(call.native.resumeRealtimeCall).not.toHaveBeenCalled();
  }),
);

test.each(away)(
  'a muted call ends when another conversation opens: %s',
  phase =>
    answered(async call => {
      await mute(call);
      await leave(call, phase);
      call.openAnotherConversation();
      await call.rerender();
      await waitFor(() =>
        expect(call.native.stopRealtimeCall).toHaveBeenCalledTimes(1),
      );
    }),
);
