import '../testSupport/recentMemoryRouteMocks';
import { savedMemoryCommitFixture } from '../testSupport/savedMemoryCommitFixture';
import { renderRecordsRouteTest as renderRoute } from '../testSupport/renderRecordsRouteTest';
import { loadUnifiedLocalMemories } from '../../memory/unifiedSavedMemories';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { cleanup } from '@testing-library/react-native';

test.each(['append', 'tombstone'])(
  'a failed read on Back after a committed %s shows failure, then Retry converges',
  async mode => {
    const fixture = savedMemoryCommitFixture();
    const { append, f, read, signal, stop, storage } = fixture;
    try {
      await fixture.seed();
      jest.mocked(loadUnifiedLocalMemories).mockImplementation(read);
      const navigation = await renderRoute();
      await fireEvent.press(screen.getByTestId('records-open-memory'));
      const first = 'saved-memory-entry-review-first';
      await screen.findByTestId(first);
      await fireEvent.press(
        screen.getByTestId('saved-memory-entry-review-other'),
      );
      expect(navigation.getSnapshot().currentRoute.name).not.toBe(
        'manual-history',
      );
      signal.mockClear();
      await act(async () => {
        if (mode === 'append') await append('review-new');
        else await storage.tombstone('review-first');
      });
      expect(signal).toHaveBeenCalled();
      const ids = (await read()).map(row => row.id);
      const onReturn = jest.mocked(loadUnifiedLocalMemories);
      const before = onReturn.mock.calls.length;
      onReturn.mockRejectedValueOnce(
        new Error('synthetic transient SQLite read failure'),
      );
      await act(async () => {
        expect(await navigation.requestBack()).toBe(true);
      });
      await waitFor(() => expect(onReturn).toHaveBeenCalledTimes(before + 1));
      expect(navigation.getSnapshot().currentRoute.name).toBe('manual-history');
      expect(ids.includes('review-new')).toBe(mode === 'append');
      expect(ids.includes('review-first')).toBe(mode === 'append');
      // Rows the commit changed are not kept behind a silent read failure.
      expect(await screen.findByText('다시 시도')).toBeTruthy();
      expect(screen.queryByTestId(first)).toBeNull();
      // Retry reads the DB and shows its committed truth.
      await fireEvent.press(screen.getByText('다시 시도'));
      if (mode === 'append')
        expect(
          await screen.findByTestId('saved-memory-entry-review-new'),
        ).toBeTruthy();
      else {
        await screen.findByTestId('saved-memory-entry-review-other');
        expect(screen.queryByTestId(first)).toBeNull();
      }
    } finally {
      stop();
      await cleanup();
      f.close();
    }
  },
);
