import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import * as protectedData from '../../storage/nativeProtectedData';
import { ConversationHistoryScreen } from '../ConversationHistoryScreen';
import * as sessionsContext from '../ConversationSessionsContext';
import { createConversationSessions } from '../conversationSessions';
import {
  historyPagingOptions,
  historyRows,
  scrollHistoryTo,
  syntheticSavedSessions,
} from '../testSupport/historyPagingFixture';

const rows = () =>
  historyRows().map(row => [row.id, row.title, row.time, row.section]);
const notice = () => screen.queryByTestId('conversation-history-recovery');
const ioFailure = () => new Error('[op-sqlite] disk I/O error');
type Witness = NonNullable<
  ReturnType<typeof protectedData.createNativeProtectedDataWitness>
>;

/** Mount History on synthetic pages with a controllable protected-data
 * witness (`native: false` leaves only the app phase, as off iOS). */
async function mount({
  native = true,
  locked = false,
  firstFails,
}: { native?: boolean; locked?: boolean; firstFails?: () => unknown } = {}) {
  const phases = new Set<(state: string) => void>();
  const appState = jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation(((type: string, listener: (state: string) => void) => {
      if (type === 'change') phases.add(listener);
      return { remove: () => phases.delete(listener) };
    }) as never);
  const phase = async (state: string) =>
    act(async () => {
      (AppState as { currentState: string }).currentState = state;
      for (const listener of [...phases]) listener(state);
    });
  await phase('active');
  const lock = { available: !locked, wake: [] as (() => void)[] };
  const witness = jest
    .spyOn(protectedData, 'createNativeProtectedDataWitness')
    .mockImplementation(() =>
      native
        ? ({
            readAvailability: async () => lock.available,
            subscribeToLoss: (_loss: () => void, available?: () => void) => {
              if (available) lock.wake.push(available);
              return () => {};
            },
          } as unknown as Witness)
        : null,
    );
  const unlock = async () =>
    act(async () => {
      lock.available = true;
      lock.wake.forEach(wake => wake());
    });
  const synthetic = historyPagingOptions();
  if (firstFails) {
    const list = synthetic.listSessions.getMockImplementation()!;
    synthetic.listSessions.mockImplementation(async cursor => {
      const error = cursor ? undefined : firstFails();
      if (error) throw error;
      return list(cursor);
    });
  }
  const store = createConversationSessions(synthetic.options);
  const hook = jest
    .spyOn(sessionsContext, 'useConversationSessions')
    .mockReturnValue(store);
  await render(<ConversationHistoryScreen onBack={jest.fn()} />);
  return {
    ...synthetic,
    lock,
    phase,
    unlock,
    close: () => {
      hook.mockRestore();
      witness.mockRestore();
      appState.mockRestore();
      store.dispose();
    },
  };
}

/** Every saved conversation is listed once, in order, under the draft. */
const expectEverySavedRowOnce = () => {
  const listed = historyRows().slice(1);
  expect(listed.map(row => row.title)).toEqual(
    syntheticSavedSessions.map(session => session.title.text),
  );
  expect(new Set(historyRows().map(row => row.id)).size).toBe(
    historyRows().length,
  );
};

// AC 8: a read refused because protected data is unavailable is told apart by
// its failure, not by the app phase. No notice; rows stay; it resumes on unlock.
test('a next-page read refused by a device lock shows no notice, keeps rows, and resumes on unlock while the list stays at its end', async () => {
  const f = await mount();
  try {
    await waitFor(() => expect(rows()).toHaveLength(51));
    const shown = rows();
    let release!: () => void;
    f.later.gate = new Promise(done => {
      release = done;
    });
    f.later.fail = () => (f.lock.available ? undefined : ioFailure());
    await scrollHistoryTo(2600);
    expect(f.listSessions).toHaveBeenCalledTimes(2);
    // The device locks before the read completes; no app phase change arrives.
    f.lock.available = false;
    await act(async () => release());
    await act(async () => {});
    expect(notice()).toBeNull();
    expect(rows()).toEqual(shown);
    // Unlock without any further scroll: the kept page is read once more.
    await f.unlock();
    await waitFor(() => expect(rows()).toHaveLength(101));
    expect(f.listSessions).toHaveBeenCalledTimes(3);
    // The resumed read asks for the same page the refused read asked for.
    expect(f.listSessions.mock.calls[2]).toEqual(f.listSessions.mock.calls[1]);
    expect(rows().slice(0, shown.length)).toEqual(shown);
    expect(notice()).toBeNull();
    await scrollHistoryTo(3000);
    await waitFor(() => expect(rows()).toHaveLength(121));
    expectEverySavedRowOnce();
  } finally {
    f.close();
  }
});

test('without the native witness, a refused next page waits for the return to the foreground without a notice', async () => {
  const f = await mount({ native: false });
  try {
    await waitFor(() => expect(rows()).toHaveLength(51));
    const shown = rows();
    let locked = false;
    f.later.fail = () =>
      locked ? new Error('Protected data is unavailable.') : undefined;
    await f.phase('inactive');
    await f.phase('background');
    locked = true;
    await scrollHistoryTo(2600);
    await act(async () => {});
    expect(notice()).toBeNull();
    expect(rows()).toEqual(shown);
    locked = false;
    await f.phase('active');
    await waitFor(() => expect(rows()).toHaveLength(101));
    expect(rows().slice(0, shown.length)).toEqual(shown);
    expect(notice()).toBeNull();
  } finally {
    f.close();
  }
});

test('a real next-page failure keeps rows and shows the notice; retrying reads the same page once and clears it', async () => {
  const f = await mount();
  try {
    await waitFor(() => expect(rows()).toHaveLength(51));
    const shown = rows();
    // The same file failure while protected data is available is real.
    let failing = true;
    f.later.fail = () => (failing ? ioFailure() : undefined);
    await scrollHistoryTo(2600);
    await waitFor(() => expect(notice()).not.toBeNull());
    expect(rows()).toEqual(shown);
    failing = false;
    await fireEvent.press(screen.getByTestId('conversation-history-retry'));
    await waitFor(() => expect(rows()).toHaveLength(101));
    expect(f.listSessions.mock.calls[2]).toEqual(f.listSessions.mock.calls[1]);
    expect(rows().slice(0, shown.length)).toEqual(shown);
    expect(notice()).toBeNull();
    // A later failure reached by scrolling clears on the next successful read.
    failing = true;
    await scrollHistoryTo(3000);
    await waitFor(() => expect(notice()).not.toBeNull());
    failing = false;
    await scrollHistoryTo(3100);
    await waitFor(() => expect(rows()).toHaveLength(121));
    expect(notice()).toBeNull();
    expectEverySavedRowOnce();
  } finally {
    f.close();
  }
});

test('the first page keeps its own failure state: a lock refusal waits for unlock, a real failure stays until its retry succeeds', async () => {
  let first: (() => unknown) | undefined = ioFailure;
  const f = await mount({ locked: true, firstFails: () => first?.() });
  try {
    // Locked: the refused first page shows no notice and reads on unlock.
    await act(async () => {});
    expect(notice()).toBeNull();
    first = undefined;
    await f.unlock();
    await waitFor(() => expect(rows()).toHaveLength(51));
    expect(notice()).toBeNull();
  } finally {
    f.close();
  }
  first = () => new Error('database disk image is malformed');
  const g = await mount({ firstFails: () => first?.() });
  try {
    await waitFor(() => expect(notice()).not.toBeNull());
    first = undefined;
    await fireEvent.press(screen.getByTestId('conversation-history-retry'));
    await waitFor(() => expect(rows()).toHaveLength(51));
    expect(notice()).toBeNull();
  } finally {
    g.close();
  }
});
