import { renderHook, waitFor } from '@testing-library/react-native';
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
