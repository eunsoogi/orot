import { liveArgumentsNotRun } from '../liveArgumentsNotRun';
import {
  questionAndAnswer,
  savedTexts,
  saves,
  spoken,
  tool,
  withCall,
  type Events,
} from '../testSupport/spokenAnswerCall';
import { act } from '@testing-library/react-native';
import { emitFakeLiveReadyBatch } from '../testSupport/fakeLiveCommonEvents';
import { witness } from '../testSupport/fakeLiveCommonNative';

test.each(['gpt-6-sol', 'gpt-6-luna'])(
  'a call saves the answer just heard, character for character: %s',
  async backendModel => {
    const previous = witness.backendModel;
    witness.backendModel = backendModel;
    try {
      await withCall(async (call, captions) => {
        await questionAndAnswer(captions);
        await call.ask('first');
        await saves(call, 'saved');
        // The conversation also holds an older written answer.
        expect(await savedTexts(call)).toEqual([spoken]);
        // The same answer stays one entry, however often it is asked for.
        await captions.assistant('저장했어요.');
        await captions.user('그 답 저장해 줘');
        await call.ask('second');
        await saves(call, 'saved', 'saved');
        expect(await savedTexts(call)).toEqual([spoken]);
      });
    } finally {
      witness.backendModel = previous;
    }
  },
);

test.each<[string, string, Events]>([
  [
    'the newest of several answers',
    '둘째 답',
    async c => {
      await c.user('첫 질문');
      await c.assistant('첫 답');
      await c.user('둘째 질문');
      await c.assistant('둘째 답');
      await c.user('저장해 줘');
    },
  ],
  [
    'the answer before words the assistant says around the save',
    spoken,
    async c => {
      await questionAndAnswer(c);
      await c.assistant('네, 저장할게요.');
    },
  ],
  [
    'an answer heard while the display received no captions',
    '배경에서 들은 답',
    async c => {
      await c.user('질문');
      await c.assistant('배경에서 ', false);
      await c.assistant('들은 답', false);
      await c.user('저장해 줘');
    },
  ],
  [
    'an answer the user interrupted, as far as it was received',
    '중간까지',
    async c => {
      await c.user('질문');
      await c.assistant('중간까지');
      await c.user('그만, 저장해 줘');
    },
  ],
  [
    'an answer when the request itself has no caption',
    '들은 답',
    async c => {
      await c.user('질문');
      await c.assistant('들은 답');
    },
  ],
])('a call keeps %s', (_name, text, events) =>
  withCall(async (call, captions) => {
    await events(captions, call);
    await call.ask('first');
    await saves(call, 'saved');
    expect(await savedTexts(call)).toEqual([text]);
  }),
);

test('a new conversation gets its stored session with its first saved answer', () =>
  withCall(async (call, captions) => {
    call.show([]);
    call.setLease(undefined);
    await questionAndAnswer(captions);
    await call.ask('first');
    await saves(call, 'saved');
    expect(await savedTexts(call)).toEqual([spoken]);
  }));

test('a write without a receipt is reported as unknown and never repeated on the call', () =>
  withCall(async (call, captions) => {
    const { storage } = call.original;
    const write = jest
      .spyOn(storage, 'saveHeardCallAnswer')
      .mockRejectedValue(new Error('Synthetic loss of the receipt'));
    await questionAndAnswer(captions);
    await call.ask('first');
    await saves(call, 'unknown');
    await call.ask('second');
    await saves(call, 'unknown', 'unknown');
    expect(write).toHaveBeenCalledTimes(1);
  }));

test('a tool argument never supplies or changes the saved text', () =>
  withCall(async (call, captions) => {
    await questionAndAnswer(captions);
    const registration =
      call.native.openLiveCall.mock.calls[0]![3].commonToolsRegistration!;
    call.replaceChallenge('forged');
    await act(async () =>
      emitFakeLiveReadyBatch(call.callId, registration, 'forged', {
        name: tool,
        args: JSON.stringify({
          target: 'previous_completed_answer',
          answer: 'Words of the model',
        }),
      }),
    );
    expect(call.results()).toEqual([JSON.parse(liveArgumentsNotRun)]);
    expect(await call.original.saved()).toEqual([]);
  }));
