import { fireEvent, screen } from '@testing-library/react-native';
import type { ConversationSessionOptions } from '../conversationSessionTypes';
import type { ConversationHistoryRow } from '../ConversationHistoryScreen';

/** 120 synthetic saved conversations, newest first, each with a saved title. */
export const syntheticSavedSessions = Array.from(
  { length: 120 },
  (_, index) => ({
    id: `saved-${String(index).padStart(3, '0')}`,
    version: 0,
    title: { kind: 'question', text: `Synthetic saved question ${index}` },
    updatedAt: new Date(Date.UTC(2026, 9, 1, 0, 120 - index)).toISOString(),
  }),
);
type Cursor = { readonly updatedAt: string; readonly id: string };

/** Session options that list saved identities in pages of 50 and never read a
 * conversation's content. A later page can wait on `later.gate` and then fail
 * with the error `later.fail` returns, as a locked device or a broken store. */
export function historyPagingOptions() {
  const slots = new Map<number, string>();
  const later: { gate?: Promise<void>; fail?: () => unknown } = {};
  const readSavedHistoryDisplay = jest.fn(async () => {
    throw new Error('History must not read an unopened conversation.');
  });
  const listSessions = jest.fn(async (cursor?: Cursor) => {
    if (cursor) {
      await later.gate;
      const error = later.fail?.();
      if (error) throw error;
    }
    const saved = syntheticSavedSessions;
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
  });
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
  return { options, listSessions, readSavedHistoryDisplay, later };
}

/** Rows History hands to its list, in display order. */
export const historyRows = () =>
  screen.getByTestId('conversation-history-list').props
    .rows as readonly ConversationHistoryRow[];

/** Scroll History's page to `y` of a 4000-point page in an 800-point viewport. */
export const scrollHistoryTo = (y: number) =>
  fireEvent.scroll(screen.getByTestId('conversation-history-page'), {
    nativeEvent: {
      contentOffset: { x: 0, y },
      layoutMeasurement: { width: 400, height: 800 },
      contentSize: { width: 400, height: 4000 },
    },
  });
