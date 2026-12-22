import { liveStoredSaveCall } from '../testSupport/liveStoredSaveCall';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { mockDevice } from '../../conversationTools/testSupport/mockStoredSaveServices';
import { generatedSaveDeclarations } from '../../conversationTools/generatedSaveDeclarations';

const tools = generatedSaveDeclarations.map(({ name }) => name);

test.each(tools)(
  'a call saves exactly the stored original after the on-screen approval: %s',
  async tool => {
    await liveStoredSaveCall(tool, async call => {
      await call.ask('first');
      await call.confirmation();
      expect(call.results()).toEqual([]);
      await fireEvent.press(screen.getByTestId('voice-action-save'));
      await waitFor(() =>
        expect(call.results()).toEqual([{ tool, status: 'saved' }]),
      );
      expect(await call.original.saved()).toEqual([call.original.id]);
      expect(screen.queryByTestId('voice-action-save')).toBeNull();
    });
  },
);

test.each(tools)(
  'a call says there is nothing to save when no original is stored: %s',
  async tool => {
    await liveStoredSaveCall(tool, async call => {
      // A reply that was never stored has no identity to save.
      call.show(
        call.original.messages.map(message => ({
          id: message.id,
          role: message.role,
          content: message.content,
        })),
      );
      await call.ask('first');
      await waitFor(() =>
        expect(call.results()).toEqual([{ tool, status: 'nothing_to_save' }]),
      );
      expect(screen.queryByTestId('voice-action-save')).toBeNull();
      expect(await call.original.saved()).toEqual([]);
    });
  },
);

test('a write without a receipt is reported as unknown and never repeated on the call', async () => {
  const tool = 'remember-health-summary';
  await liveStoredSaveCall(tool, async call => {
    const { storage } = call.original;
    const write = jest.fn(
      async (input: Parameters<typeof storage.bookmarkHealthSummary>[0]) => {
        await storage.bookmarkHealthSummary(input);
        throw new Error('Synthetic loss after the commit');
      },
    );
    mockDevice.bookmarks = { ...storage, bookmarkHealthSummary: write };
    await call.ask('first');
    await call.confirmation();
    await fireEvent.press(screen.getByTestId('voice-action-save'));
    await waitFor(() =>
      expect(call.results()).toEqual([{ tool, status: 'unknown' }]),
    );
    await call.ask('second');
    await waitFor(() =>
      expect(call.results()).toEqual([
        { tool, status: 'unknown' },
        { tool, status: 'unknown' },
      ]),
    );
    expect(screen.queryByTestId('voice-action-save')).toBeNull();
    expect(write).toHaveBeenCalledTimes(1);
  });
});

test('a save the user declined can be asked for again and then saved once', async () => {
  const tool = 'remember-conversation-answer';
  await liveStoredSaveCall(tool, async call => {
    await call.ask('first');
    await call.confirmation();
    await fireEvent.press(screen.getByTestId('voice-action-cancel'));
    await waitFor(() => expect(call.results()).toHaveLength(1));
    await call.ask('second');
    await call.confirmation();
    // The confirmation shows the stored answer itself, not call speech.
    expect(screen.getByText('Stored synthetic answer')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('voice-action-save'));
    await waitFor(() =>
      expect(call.results()).toEqual([
        { tool, status: 'not_saved' },
        { tool, status: 'saved' },
      ]),
    );
    expect(await call.original.saved()).toEqual([call.original.id]);
  });
});
