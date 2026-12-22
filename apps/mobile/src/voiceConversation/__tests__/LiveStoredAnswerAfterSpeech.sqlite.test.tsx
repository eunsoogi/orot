import {
  older,
  press,
  questionAndAnswer,
  saves,
  tool,
  withCall,
  type Events,
} from '../testSupport/spokenAnswerCall';
import { liveStoredSaveCall } from '../testSupport/liveStoredSaveCall';
import { act, screen, waitFor } from '@testing-library/react-native';
import { generatedSaveDeclarations } from '../../conversationTools/generatedSaveDeclarations';
import { fakeCallCaptions } from '../testSupport/fakeCallCaptions';
import {
  emitFakeLiveCaption,
  emitFakeLiveSpeech,
} from '../testSupport/fakeLiveCommonEvents';

const others = generatedSaveDeclarations
  .map(({ name }) => name)
  .filter(name => name !== tool);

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
