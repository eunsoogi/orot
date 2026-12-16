import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { ConversationHistoryScreen } from '../ConversationHistoryScreen';
import * as sessionsContext from '../ConversationSessionsContext';
import { createConversationSessions } from '../conversationSessions';
import type { ConversationSessionOptions } from '../conversationSessionTypes';
import type { ConversationHistoryRow } from '../ConversationHistoryScreen';

const saved = Array.from({ length: 120 }, (_, index) => ({
  id: `saved-${String(index).padStart(3, '0')}`,
  version: 0,
  updatedAt: new Date(Date.UTC(2026, 9, 1, 0, 120 - index)).toISOString(),
}));

function syntheticOptions() {
  const slots = new Map<number, string>();
  const readSavedHistoryDisplay = jest.fn(async () => {
    throw new Error('History must not read an unopened conversation.');
  });
  const listSessions = jest.fn(
    async (cursor?: { readonly updatedAt: string; readonly id: string }) => {
      const start = cursor
        ? saved.findIndex(item => item.id === cursor.id) + 1
        : 0;
      const items = saved.slice(start, start + 50);
      const last = items.at(-1);
      return {
        items,
        nextCursor:
          start + 50 < saved.length && last
            ? { id: last.id, updatedAt: last.updatedAt }
            : null,
        ...(cursor ? {} : { total: saved.length }),
      };
    },
  );
  const options = {
    listSessions,
    readSavedHistoryDisplay,
    restoreSession: async () => [],
    restoreSessionPage: async () => {
      throw new Error('History must not read an unopened conversation.');
    },
    retention: {
      activeIdentity: (id: number) => slots.get(id) ?? null,
      activeLease: (id: number) =>
        slots.has(id) ? { id: slots.get(id)!, version: 0 } : null,
      attachListed: (id: number, durableId: string) => {
        slots.set(id, durableId);
      },
      invalidate: () => {},
    },
  } as unknown as ConversationSessionOptions;
  return { options, listSessions, readSavedHistoryDisplay };
}

const rows = () =>
  screen.getByTestId('conversation-history-list').props
    .rows as readonly ConversationHistoryRow[];

test('History shows the full count, reads later pages near the end, and keeps shown rows in place', async () => {
  const { options, listSessions, readSavedHistoryDisplay } = syntheticOptions();
  const store = createConversationSessions(options);
  const hook = jest
    .spyOn(sessionsContext, 'useConversationSessions')
    .mockReturnValue(store);
  try {
    await render(<ConversationHistoryScreen onBack={jest.fn()} />);
    await waitFor(() => expect(rows()).toHaveLength(51));
    // The draft plus every saved conversation, as when all were attached.
    expect(
      screen.getByTestId('conversation-history-count').props.children,
    ).toBe('121개의 대화');
    const shown = rows().map(row => [row.id, row.title, row.time, row.section]);
    const page = screen.getByTestId('conversation-history-page');
    // Far from the end: no further read.
    await fireEvent(page, 'layout', {
      nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 800 } },
    });
    await fireEvent(page, 'contentSizeChange', 400, 4000);
    expect(listSessions).toHaveBeenCalledTimes(1);
    await fireEvent.scroll(page, {
      nativeEvent: {
        contentOffset: { x: 0, y: 2600 },
        layoutMeasurement: { width: 400, height: 800 },
        contentSize: { width: 400, height: 4000 },
      },
    });
    await waitFor(() => expect(rows()).toHaveLength(101));
    expect(listSessions).toHaveBeenCalledTimes(2);
    expect(
      rows()
        .slice(0, shown.length)
        .map(row => [row.id, row.title, row.time, row.section]),
    ).toEqual(shown);
    expect(
      screen.getByTestId('conversation-history-count').props.children,
    ).toBe('121개의 대화');
    expect(readSavedHistoryDisplay).not.toHaveBeenCalled();
  } finally {
    hook.mockRestore();
    store.dispose();
  }
});
