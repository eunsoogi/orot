import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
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
type Cursor = { readonly updatedAt: string; readonly id: string };

/** Pages of saved identities; a later page can wait and then be refused. */
function syntheticOptions() {
  const slots = new Map<number, string>();
  const later: { gate?: Promise<void>; refuse?: () => boolean } = {};
  const listSessions = jest.fn(async (cursor?: Cursor) => {
    if (cursor) {
      await later.gate;
      if (later.refuse?.()) throw new Error('Protected data is unavailable.');
    }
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
    readSavedHistoryDisplay: async () => {
      throw new Error('History must not read an unopened conversation.');
    },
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
  return { options, listSessions, later };
}

const rows = () =>
  (
    screen.getByTestId('conversation-history-list').props
      .rows as readonly ConversationHistoryRow[]
  ).map(row => [row.id, row.title, row.time, row.section]);
const notice = () => screen.queryByTestId('conversation-history-recovery');
const nearEnd = (y: number) =>
  fireEvent.scroll(screen.getByTestId('conversation-history-page'), {
    nativeEvent: {
      contentOffset: { x: 0, y },
      layoutMeasurement: { width: 400, height: 800 },
      contentSize: { width: 400, height: 4000 },
    },
  });

async function mount() {
  const listeners = new Set<(state: string) => void>();
  const appState = jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation(((type: string, listener: (state: string) => void) => {
      if (type === 'change') listeners.add(listener);
      return { remove: () => listeners.delete(listener) };
    }) as never);
  const phase = async (state: string) =>
    act(async () => {
      (AppState as { currentState: string }).currentState = state;
      for (const listener of [...listeners]) listener(state);
    });
  await phase('active');
  const synthetic = syntheticOptions();
  const store = createConversationSessions(synthetic.options);
  const hook = jest
    .spyOn(sessionsContext, 'useConversationSessions')
    .mockReturnValue(store);
  await render(<ConversationHistoryScreen onBack={jest.fn()} />);
  await waitFor(() => expect(rows()).toHaveLength(51));
  return {
    ...synthetic,
    phase,
    shown: rows(),
    close: () => {
      hook.mockRestore();
      appState.mockRestore();
      store.dispose();
    },
  };
}

// AC 8: leaving, locking or returning never changes rows already shown, as on
// main, which reads no later page and shows no notice for a lock.
test('a next-page read refused because the device locked shows no notice, keeps rows, and reads the page after unlock', async () => {
  const f = await mount();
  try {
    let release!: () => void;
    f.later.gate = new Promise(done => {
      release = done;
    });
    let locked = false;
    f.later.refuse = () => locked;
    await nearEnd(2600);
    expect(f.listSessions).toHaveBeenCalledTimes(2);
    // The device locks before the read completes; protected data is refused.
    await f.phase('inactive');
    await f.phase('background');
    locked = true;
    await act(async () => release());
    await act(async () => {});
    expect(notice()).toBeNull();
    expect(rows()).toEqual(f.shown);
    // Layout events while locked do not read or report either.
    await nearEnd(2650);
    expect(notice()).toBeNull();
    // Unlocking reads the page again; it attaches below the rows shown.
    locked = false;
    await f.phase('active');
    await waitFor(() => expect(rows()).toHaveLength(101));
    expect(rows().slice(0, f.shown.length)).toEqual(f.shown);
    expect(notice()).toBeNull();
  } finally {
    f.close();
  }
});

test('a real next-page failure shows the notice, and a later successful page read clears it', async () => {
  const f = await mount();
  try {
    let failing = true;
    f.later.refuse = () => failing;
    await nearEnd(2600);
    await waitFor(() => expect(notice()).not.toBeNull());
    expect(rows()).toEqual(f.shown);
    failing = false;
    await nearEnd(2700);
    await waitFor(() => expect(rows()).toHaveLength(101));
    expect(rows().slice(0, f.shown.length)).toEqual(f.shown);
    expect(notice()).toBeNull();
  } finally {
    f.close();
  }
});
