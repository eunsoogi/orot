import { act, cleanup, render, screen } from '@testing-library/react-native';
import { createManualHistoryRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import type { ManualHistoryScreenRecord } from '../../manualHistory/types';
import {
  installRecentManualNoteTapSchema,
  readRecentManualNoteTipStamps,
} from '../../storage/recentManualNoteTapSchema';
import { HistoryMemoryDetail } from '../HistoryMemoryDetail';

const id = 'conversation-local-memory:synthetic-original';
const input = {
  kind: 'note',
  title: 'Synthetic selected note',
  details: 'Synthetic original body',
  effectiveDate: { status: 'unknown' },
} as const;

test('a same-ID replacement committed while child history waits never paints the replacement lineage', async () => {
  const f = openSqliteTestDatabase(':memory:');
  const { database } = f;
  const store = createManualHistoryRepository(database, { createId: () => id });
  let entered!: () => void;
  let release!: () => void;
  const began = new Promise<void>(resolve => {
    entered = resolve;
  });
  const held = new Promise<void>(resolve => {
    release = resolve;
  });
  try {
    await runMigrations(database);
    await database.transaction(installRecentManualNoteTapSchema);
    const initial = await store.create(input);
    const record: ManualHistoryScreenRecord = {
      ...initial,
      provenance: { origin: initial.provenance.origin },
    };
    const exact = (await readRecentManualNoteTipStamps(database, [id])).get(id);
    const read = jest.fn(async () => {
      entered();
      await held;
      return (await store.history(id)).map(row => ({
        ...row,
        provenance: { origin: row.provenance.origin },
      }));
    });
    await render(
      <HistoryMemoryDetail
        record={record}
        onChanged={jest.fn()}
        onDeleted={jest.fn()}
        proveSelected={async current =>
          Boolean(exact) &&
          current() &&
          (await readRecentManualNoteTipStamps(database, [id])).get(id) ===
            exact &&
          current()
        }
        openRepository={async () => ({
          list: jest.fn(),
          create: jest.fn(),
          correct: jest.fn(),
          delete: jest.fn(),
          history: read,
          currentOwner: () => true,
        })}
      />,
    );
    await began;
    await store.delete(id);
    await store.create({ ...input, title: 'Synthetic foreign lineage' });
    await act(async () => release());
    expect(await screen.findByRole('alert')).toBeVisible();
    expect(screen.queryByText('Synthetic foreign lineage')).toBeNull();
    expect(screen.queryByTestId('manual-history-current-title')).toBeNull();
    expect(read).toHaveBeenCalledTimes(1);
  } finally {
    release();
    await cleanup();
    f.close();
  }
});
