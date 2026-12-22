import { liveStoredSaveCall } from '../testSupport/liveStoredSaveCall';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { generatedSaveDeclarations } from '../../conversationTools/generatedSaveDeclarations';
import { fakeCallCaptions } from '../testSupport/fakeCallCaptions';
import {
  emitFakeLiveCaption,
  emitFakeLiveReadyBatch,
  emitFakeLiveSpeech,
} from '../testSupport/fakeLiveCommonEvents';
import { witness } from '../testSupport/fakeLiveCommonNative';

const tool = 'remember-conversation-answer';
const others = generatedSaveDeclarations
  .map(({ name }) => name)
  .filter(name => name !== tool);
const older = 'Stored synthetic answer';
const spoken = ' 합성 답변은  이렇게 말했어요.\n두 번째 줄 👩‍⚕️ ';

type Call = Parameters<Parameters<typeof liveStoredSaveCall>[1]>[0];
type Captions = ReturnType<typeof fakeCallCaptions>;
type Events = (captions: Captions, call: Call) => Promise<unknown>;

const press = (id: 'save' | 'cancel') =>
  fireEvent.press(screen.getByTestId(`voice-action-${id}`));
const saves = (call: Call, ...statuses: string[]) =>
  waitFor(() =>
    expect(call.results()).toEqual(statuses.map(status => ({ tool, status }))),
  );
/** The exact characters on screen; text queries would trim and join spaces. */
const shown = async (text: string) => {
  await screen.findByTestId('voice-action-save');
  expect(screen.getAllByText(/\S/u).map(node => node.props.children)).toContain(
    text,
  );
};
const savedTexts = async ({ original }: Call) =>
  Promise.all(
    (await original.saved()).map(id =>
      original.storage.readSavedConversationAnswer(id, () => true),
    ),
  );
const withCall = (run: (call: Call, captions: Captions) => Promise<void>) =>
  liveStoredSaveCall(tool, call => run(call, fakeCallCaptions(call)));

async function questionAndAnswer(captions: Captions) {
  await captions.user('합성 질문');
  await captions.assistant(spoken);
  await captions.user('방금 답 저장해 줘');
}

test.each(['gpt-6-sol', 'gpt-6-luna'])(
  'a call saves the answer just heard, character for character: %s',
  async backendModel => {
    const previous = witness.backendModel;
    witness.backendModel = backendModel;
    try {
      await withCall(async (call, captions) => {
        await questionAndAnswer(captions);
        await call.ask('first');
        await shown(spoken);
        // The conversation also holds an older written answer.
        expect(screen.queryByText(older)).toBeNull();
        expect(call.results()).toEqual([]);
        expect(await call.original.saved()).toEqual([]);
        await press('save');
        await saves(call, 'saved');
        expect(await savedTexts(call)).toEqual([spoken]);
        // The same answer stays one entry, however often it is asked for.
        await captions.assistant('저장했어요.');
        await captions.user('그 답 저장해 줘');
        await call.ask('second');
        await shown(spoken);
        await press('save');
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
])('a call offers %s', (_name, text, events) =>
  withCall(async (call, captions) => {
    await events(captions, call);
    await call.ask('first');
    await shown(text);
    expect(screen.queryByText(older)).toBeNull();
    await press('save');
    await saves(call, 'saved');
    expect(await savedTexts(call)).toEqual([text]);
  }),
);

test('a declined answer is offered again, not the words about the save', () =>
  withCall(async (call, captions) => {
    await questionAndAnswer(captions);
    await call.ask('first');
    await shown(spoken);
    await press('cancel');
    await saves(call, 'not_saved');
    expect(await call.original.saved()).toEqual([]);
    await captions.assistant('저장하지 않았어요.');
    await captions.user('아니, 저장해 줘');
    await call.ask('second');
    await shown(spoken);
    await press('save');
    await saves(call, 'not_saved', 'saved');
    expect(await savedTexts(call)).toEqual([spoken]);
  }));

test('a new conversation gets its stored session with its first saved answer', () =>
  withCall(async (call, captions) => {
    call.show([]);
    call.setLease(undefined);
    await questionAndAnswer(captions);
    await call.ask('first');
    await shown(spoken);
    await press('save');
    await saves(call, 'saved');
    expect(await savedTexts(call)).toEqual([spoken]);
  }));

test.each<[string, Events]>([
  ['before anyone speaks', async () => {}],
  [
    'after the user spoke and before any spoken answer',
    async c => c.user('저장해 줘'),
  ],
  [
    'after an answer was spoken on another call',
    () =>
      act(async () => {
        emitFakeLiveSpeech('live-1-999');
        emitFakeLiveCaption('live-1-999', 'assistant', 'Another call');
      }),
  ],
  [
    'when the conversation stored it after the last spoken answer',
    async (c, call) => {
      const { messages } = call.original;
      call.show(messages.slice(0, 1));
      await questionAndAnswer(c);
      call.show(messages);
    },
  ],
  [
    'when the assistant only spoke about an earlier save',
    async (c, call) => {
      await c.user('저장해 줘');
      await call.ask('earlier');
      await call.confirmation();
      await press('cancel');
      await saves(call, 'not_saved');
      await c.assistant('저장하지 않았어요.');
      await c.user('저장해 줘');
    },
  ],
])('a call saves the stored answer %s', (_name, events) =>
  withCall(async (call, captions) => {
    await events(captions, call);
    await call.ask('first');
    await call.confirmation();
    expect(screen.getByText(older)).toBeTruthy();
    await press('save');
    await waitFor(() =>
      expect(call.results().at(-1)).toEqual({ tool, status: 'saved' }),
    );
    expect(await call.original.saved()).toEqual([call.original.id]);
  }),
);

test.each<[string, Events]>([
  [
    'an answer without captions',
    (_, call) => act(async () => emitFakeLiveSpeech(call.callId)),
  ],
  [
    'an answer past the bound of the caption record',
    async c => {
      await questionAndAnswer(c);
      c.truncate();
    },
  ],
  [
    'an answer whose caption record cannot be read',
    async (c, call) => {
      await questionAndAnswer(c);
      call.native.readLiveCallCaptions.mockRejectedValue(new Error('closed'));
    },
  ],
])('a call never offers the older stored answer after %s', (_name, events) =>
  withCall(async (call, captions) => {
    await events(captions, call);
    await call.ask('first');
    await saves(call, 'nothing_to_save');
    expect(screen.queryByTestId('voice-action-save')).toBeNull();
    expect(await call.original.saved()).toEqual([]);
  }),
);

test('a write without a receipt is reported as unknown and never repeated on the call', () =>
  withCall(async (call, captions) => {
    const { storage } = call.original;
    const write = jest
      .spyOn(storage, 'saveHeardCallAnswer')
      .mockRejectedValue(new Error('Synthetic loss of the receipt'));
    await questionAndAnswer(captions);
    await call.ask('first');
    await shown(spoken);
    await press('save');
    await saves(call, 'unknown');
    await call.ask('second');
    await saves(call, 'unknown', 'unknown');
    expect(screen.queryByTestId('voice-action-save')).toBeNull();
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
    expect(screen.queryByTestId('voice-action-save')).toBeNull();
    expect(call.results()).toEqual([]);
    expect(await call.original.saved()).toEqual([]);
  }));

test('words received while the confirmation is open do not change the saved text', () =>
  withCall(async (call, captions) => {
    await questionAndAnswer(captions);
    await call.ask('first');
    await shown(spoken);
    await captions.assistant('저장할까요?');
    await shown(spoken);
    await press('save');
    await saves(call, 'saved');
    expect(await savedTexts(call)).toEqual([spoken]);
  }));

test.each(others)(
  'a spoken answer does not change the save of a stored result: %s',
  async other => {
    await liveStoredSaveCall(other, async call => {
      await questionAndAnswer(fakeCallCaptions(call));
      await call.ask('first');
      await call.confirmation();
      await press('save');
      await waitFor(() =>
        expect(call.results()).toEqual([{ tool: other, status: 'saved' }]),
      );
      expect(await call.original.saved()).toEqual([call.original.id]);
    });
  },
);
