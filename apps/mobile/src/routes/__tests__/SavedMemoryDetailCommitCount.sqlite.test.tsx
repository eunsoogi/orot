import '../testSupport/recentMemoryRouteMocks';
import { savedMemoryCommitFixture } from '../testSupport/savedMemoryCommitFixture';
import { renderRecordsRouteTest as renderRoute } from '../testSupport/renderRecordsRouteTest';
import { loadUnifiedLocalMemories } from '../../memory/unifiedSavedMemories';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { cleanup } from '@testing-library/react-native';

test.each(['append', 'tombstone', 'unchanged'] as const)(
  'a saved memory commit while another detail is open shows on Back: %s',
  async mode => {
    const fixture = savedMemoryCommitFixture();
    const { append, f, read, signal, stop, storage } = fixture;
    try {
      await fixture.seed();
      const load = jest
        .mocked(loadUnifiedLocalMemories)
        .mockImplementation(read);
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
        else if (mode === 'tombstone') await storage.tombstone('review-first');
      });
      expect(signal).toHaveBeenCalledTimes(mode === 'unchanged' ? 0 : 1);
      const loads = load.mock.calls.length;
      const ids = (await read()).map(row => row.id);
      await act(async () => {
        expect(await navigation.requestBack()).toBe(true);
      });
      expect(navigation.getSnapshot().currentRoute.name).toBe('manual-history');
      if (mode === 'unchanged') {
        // An unchanged Back keeps the list without another read.
        expect(screen.getByTestId(first)).toBeTruthy();
        expect(load).toHaveBeenCalledTimes(loads);
      } else if (mode === 'append') {
        expect(ids).toContain('review-new');
        await waitFor(() =>
          expect(
            screen.queryByTestId('saved-memory-entry-review-new'),
          ).not.toBeNull(),
        );
      } else {
        expect(ids).not.toContain('review-first');
        await waitFor(() =>
          expect(Boolean(screen.queryByTestId(first))).toBe(false),
        );
      }
      expect(load).toHaveBeenCalledTimes(
        loads + (mode === 'unchanged' ? 0 : 1),
      );
    } finally {
      stop();
      await cleanup();
      f.close();
    }
  },
);
