import { liveStoredSaveCall } from '../testSupport/liveStoredSaveCall';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { generatedSaveDeclarations } from '../../conversationTools/generatedSaveDeclarations';
import {
  emitFakeLiveCaption,
  emitFakeLiveSpeech,
} from '../testSupport/fakeLiveCommonEvents';

const answer = 'remember-conversation-answer';
const others = generatedSaveDeclarations
  .map(({ name }) => name)
  .filter(name => name !== answer);

type Events = (callId: string) => void;
const userSpeaks: Events = id =>
  emitFakeLiveCaption(id, 'user', 'Synthetic question');

test.each<[string, Events]>([
  ['before anyone speaks', () => {}],
  ['after the user spoke and before any spoken answer', userSpeaks],
  [
    'after an answer was spoken on another call',
    () => {
      emitFakeLiveSpeech('live-1-999');
      emitFakeLiveCaption('live-1-999', 'assistant', 'Another call');
    },
  ],
])('a call saves the stored answer %s', async (_name, events) => {
  await liveStoredSaveCall(answer, async call => {
    await act(async () => events(call.callId));
    await call.ask('first');
    await call.confirmation();
    expect(screen.getByText('Stored synthetic answer')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('voice-action-save'));
    await waitFor(() =>
      expect(call.results()).toEqual([{ tool: answer, status: 'saved' }]),
    );
    expect(await call.original.saved()).toEqual([call.original.id]);
  });
});

test.each<[string, Events]>([
  [
    'one spoken question and answer',
    id => {
      userSpeaks(id);
      emitFakeLiveSpeech(id);
      emitFakeLiveCaption(id, 'assistant', 'Synthetic spoken answer');
    },
  ],
  [
    'a spoken answer the user interrupted',
    id => {
      userSpeaks(id);
      emitFakeLiveSpeech(id);
      emitFakeLiveCaption(id, 'user', 'Synthetic interruption');
    },
  ],
  ['a spoken answer without captions', emitFakeLiveSpeech],
  [
    'an answer caption that arrives before its audio',
    id => emitFakeLiveCaption(id, 'assistant', 'Synthetic spoken answer'),
  ],
])(
  'a call never offers the older stored answer after %s',
  async (_name, events) => {
    await liveStoredSaveCall(answer, async call => {
      await act(async () => events(call.callId));
      await call.ask('first');
      await waitFor(() => expect(call.results()).toHaveLength(1));
      expect(call.results()).toEqual([
        { tool: answer, status: 'nothing_to_save' },
      ]);
      expect(screen.queryByTestId('voice-action-save')).toBeNull();
      expect(await call.original.saved()).toEqual([]);
    });
  },
);

test.each(others)(
  'a spoken answer does not change the save of a stored result: %s',
  async tool => {
    await liveStoredSaveCall(tool, async call => {
      await act(async () => emitFakeLiveSpeech(call.callId));
      await call.ask('first');
      await call.confirmation();
      await fireEvent.press(screen.getByTestId('voice-action-save'));
      await waitFor(() =>
        expect(call.results()).toEqual([{ tool, status: 'saved' }]),
      );
      expect(await call.original.saved()).toEqual([call.original.id]);
    });
  },
);
