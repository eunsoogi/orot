import { act, renderHook, waitFor } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import type { CalendarAccessState } from '../types';
import { useCalendarAccessRecord } from '../useCalendarAccessRecord';

const mockConnection = openSqliteTestDatabase(':memory:');
jest.mock('../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: async () => mockConnection.database,
}));
afterAll(() => mockConnection.close());

const stored = async () => {
  const schema = await mockConnection.database.execute(
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'calendar_access_record'",
  );
  if (!schema.rows.length) return 'none';
  return (
    await mockConnection.database.execute(
      'SELECT full_access FROM calendar_access_record',
    )
  ).rows[0]?.full_access;
};

/** The app-wide calendar sync owner's observed access is stored; unchanged
 * full access never writes, and nothing is stored before runtime is active. */
test('stores calendar access as the app observes it', async () => {
  type Props = { access: CalendarAccessState | null; active: boolean };
  const view = await renderHook(
    ({ access, active }: Props) => useCalendarAccessRecord(access, active),
    {
      initialProps: { access: 'denied', active: false } as Props,
    },
  );
  expect(await stored()).toBe('none');
  await view.rerender({ access: 'fullAccess', active: true });
  expect(await stored()).toBe('none');
  await view.rerender({ access: 'denied', active: true });
  await waitFor(async () => expect(await stored()).toBe(0));
  await view.rerender({ access: null, active: true });
  expect(await stored()).toBe(0);
  await view.rerender({ access: 'fullAccess', active: true });
  await waitFor(async () => expect(await stored()).toBe(1));
  await view.unmount();
});

/** Same day, access already full and settled: the sync owner reads nothing
 * on return, but the status probe still runs on every return to the
 * foreground and stores a withdrawal made in Settings. No events are read. */
test('every foreground return probes access and stores a withdrawal', async () => {
  let change: ((state: AppStateStatus) => void) | undefined;
  const listen = jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((_event, handler) => {
      change = handler as typeof change;
      return { remove: jest.fn() } as never;
    });
  let access: 'fullAccess' | 'denied' = 'fullAccess';
  const bridge = {
    readEventSourceState: jest.fn(async () => ({ access, generation: 'g' })),
    listEventsInRange: jest.fn(),
  };
  try {
    const view = await renderHook(() =>
      useCalendarAccessRecord('fullAccess', true, bridge),
    );
    await waitFor(async () => expect(await stored()).toBe(1));
    access = 'denied';
    await act(async () => change?.('background'));
    expect(bridge.readEventSourceState).not.toHaveBeenCalled();
    await act(async () => change?.('active'));
    await waitFor(async () => expect(await stored()).toBe(0));
    access = 'fullAccess';
    await act(async () => change?.('inactive'));
    await act(async () => change?.('active'));
    await waitFor(async () => expect(await stored()).toBe(1));
    expect(bridge.readEventSourceState).toHaveBeenCalledTimes(2);
    expect(bridge.listEventsInRange).not.toHaveBeenCalled();
    await view.unmount();
  } finally {
    listen.mockRestore();
  }
});
