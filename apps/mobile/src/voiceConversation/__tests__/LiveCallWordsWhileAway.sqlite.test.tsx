import { liveSpokenSaveCall } from '../testSupport/liveSpokenSaveCall';
import { act, screen, waitFor } from '@testing-library/react-native';
import { DeviceEventEmitter } from 'react-native';
import { heldWrite, interruptWrite } from '../testSupport/aroundLiveSaveWrite';
import { conversationToolIds as ids } from '../../conversationTools/conversationToolDeclarations';
import { t } from '../../i18n';
import {
  emitFakeLiveCaption,
  emitFakeLiveSpeech,
  emitFakeLiveSystemCall,
} from '../testSupport/fakeLiveCommonEvents';
import {
  leaveForBackground,
  press,
  returnFromBackground,
} from '../testSupport/liveSaveInterruptions';

type Call = Parameters<Parameters<typeof liveSpokenSaveCall>[0]>[0];
type Role = 'user' | 'assistant';
// Every line renders the conversation again, which takes long on a busy runner.
jest.setTimeout(60_000);

const statement = '저는 매일 아침에 삼십 분씩 걸어요.';

const lines = () =>
  screen
    .queryAllByTestId('voice-transcript-line')
    .map(line => String(line.props.accessibilityLabel));
const answer = 'assistant-line';
const say = (call: Call, text: string) =>
  act(async () => emitFakeLiveCaption(call.callId, 'assistant', text));
/** What native hands over on the return, or right before it ends the call. */
const late = (call: Call, role: Role, itemId: string, text: string) =>
  act(async () => emitFakeLiveCaption(call.callId, role, text, { itemId }));
const open = (run: (call: Call) => Promise<void>) =>
  liveSpokenSaveCall(async call => {
    await act(async () => {
      emitFakeLiveSystemCall(call.callId, true);
      emitFakeLiveSpeech(call.callId);
    });
    await run(call);
  });

test.each([false, true])(
  'words spoken while away complete the screen in their order: muted %s',
  muted =>
    open(async call => {
      await call.say('약을 먹어도 될까요?');
      await say(call, '먼저 ');
      if (muted) await press('voice-call-mute');
      const shown = screen.getAllByTestId('voice-transcript-line');
      await leaveForBackground(call);
      expect(screen.getAllByTestId('voice-transcript-line')).toEqual(shown);
      await returnFromBackground(call);
      await late(call, 'assistant', answer, '먼저 드시지 마세요. ');
      expect(lines()).toEqual([
        '나: 약을 먹어도 될까요?',
        '비서: 먼저 드시지 마세요. ',
      ]);
      await say(call, '먼저 드시지 마세요. 확인하세요.');
      expect(lines()).toEqual([
        '나: 약을 먹어도 될까요?',
        '비서: 먼저 드시지 마세요. 확인하세요.',
      ]);
      // The lines that were there are the same ones, not new copies.
      expect(screen.getAllByTestId('voice-transcript-line')).toEqual(shown);
      expect(
        screen.queryAllByText(t('ragConversation.voice.muted')),
      ).toHaveLength(muted ? 1 : 0);
      expect(call.native.stopRealtimeCall).not.toHaveBeenCalled();
    }),
);

test.each([30, 1])(
  '%s lines from away push no line off the screen, now or later',
  count =>
    open(async call => {
      const expected: string[] = [];
      const show = async (index: number, whileAway: boolean, more = '') => {
        const role = index % 2 ? 'assistant' : 'user';
        const text = `합성 줄 ${index}${more}`;
        expected[index] = `${role === 'user' ? '나' : '비서'}: ${text}`;
        await act(async () =>
          DeviceEventEmitter.emit('VoiceRealtimeTranscript', {
            callId: call.callId,
            itemId: `observed-${index}`,
            role,
            text,
            ...(whileAway ? { whileAway } : {}),
          }),
        );
      };
      for (let index = 0; index < 15; index++) await show(index, false);
      await leaveForBackground(call);
      await returnFromBackground(call);
      const back = 15 + count;
      for (let index = 15; index < back; index++) await show(index, true);
      // The last line goes on in front, and so does the call.
      await show(back - 1, false, ' 계속');
      for (let index = back; index < back + 8; index++)
        await show(index, false);
      expect(lines()).toEqual(expected);
    }),
);

test('a call that stays in front keeps its newest twenty lines', () =>
  open(async call => {
    for (let index = 0; index < 25; index++)
      await call.say(`합성 줄 ${index}`, `observed-${index}`);
    expect(lines()).toEqual(
      Array.from({ length: 20 }, (_, index) => `나: 합성 줄 ${index + 5}`),
    );
  }));

test.each([false, true])(
  'a call that ended while away shows its last words: muted %s',
  muted =>
    open(async call => {
      await say(call, '먼저 ');
      if (muted) await press('voice-call-mute');
      await leaveForBackground(call);
      await late(call, 'assistant', answer, '먼저 드시지 마세요.');
      await act(async () =>
        DeviceEventEmitter.emit('VoiceRealtimeInterrupted', {
          callId: call.callId,
        }),
      );
      await returnFromBackground(call);
      expect(lines()).toEqual(['비서: 먼저 드시지 마세요.']);
      expect(call.native.stopRealtimeCall).toHaveBeenCalledTimes(1);
    }),
);

test('late words of the person do not end a save that is being written', () =>
  open(async call => {
    const write = heldWrite();
    call.interruptNextWrite(next =>
      interruptWrite(next, 'before the commit', write.hold),
    );
    await call.say(`${statement} 이거 기억해 줘`);
    await call.change({ from: statement }, 'first');
    await write.started;
    await leaveForBackground(call);
    await returnFromBackground(call);
    await late(call, 'user', 'observed-3', '고마워');
    await act(async () => write.release());
    await waitFor(() =>
      expect(call.results()).toEqual([{ tool: ids.changes, status: 'saved' }]),
    );
    expect(await call.saved()).toHaveLength(1);
    expect(lines().at(-1)).toBe('나: 고마워');
  }));

test('late words of the person show during a mute', () =>
  open(async call => {
    await press('voice-call-mute');
    await act(async () =>
      emitFakeLiveCaption(call.callId, 'user', '합성 질문'),
    );
    expect(lines()).toEqual(['나: 합성 질문']);
    expect(screen.getByText(t('ragConversation.voice.muted'))).toBeVisible();
  }));
