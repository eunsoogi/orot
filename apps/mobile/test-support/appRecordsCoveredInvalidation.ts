import type { SourceRecord } from '@orot/domain';
import { act, screen } from '@testing-library/react-native';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../packages/storage/__tests__/sqliteTestDatabase';
import { agentMemoryDatabaseFacade } from '../src/storage/agentMemoryDatabaseFacade';
import { notifyRecentSourceSaved } from '../src/storage/recentSourceEvents';
import { SqlCipherAgentMemoryStorage } from '../src/storage/agentMemoryStorage';

export async function expectCoveredRecordsInvalidation({
  filename,
  database,
  phase,
  source,
  mediaTitle,
  memoryId,
  memoryRow,
  expectNoReads,
}: {
  filename: string;
  database: SqlDatabase;
  phase: (phase: 'active' | 'background') => Promise<unknown>;
  source: SourceRecord;
  mediaTitle: string;
  memoryId: string;
  memoryRow: string;
  expectNoReads: () => void;
}) {
  await screen.findByTestId(memoryRow);
  const hidden = { includeHiddenElements: true };
  const writer = openSqliteTestDatabase(filename);
  const editedTitle = 'Synthetic revised foreground document';
  try {
    await phase('background');
    expect(screen.getByText(mediaTitle, hidden)).toBeOnTheScreen();
    expect(screen.getByTestId('records-recent-sources', hidden)).toHaveProp(
      'pointerEvents',
      'none',
    );
    expectNoReads();
    await act(async () => {
      await createRecordRepository(writer.database).put('source_record', {
        ...source,
        title: editedTitle,
      });
      notifyRecentSourceSaved();
    });
    expect(screen.queryByText(mediaTitle, hidden)).toBeNull();
    await phase('active');
    await screen.findByText(editedTitle);
    await screen.findByTestId(memoryRow);

    await phase('background');
    expect(screen.getByTestId(memoryRow, hidden)).toBeOnTheScreen();
    // A different facade of the canonical owner publishes the real durable
    // memory event while the Records action lease is absent.
    const memory = new SqlCipherAgentMemoryStorage(
      agentMemoryDatabaseFacade(database),
    );
    await act(async () => memory.tombstone(memoryId));
    expect(screen.queryByTestId(memoryRow, hidden)).toBeNull();
    await phase('active');
    await screen.findByText(editedTitle);
    expect(screen.queryByTestId(memoryRow, hidden)).toBeNull();

    await phase('background');
    await act(async () => {
      // A second physical writer bypasses the app's source-deletion event.
      expect(
        await createRecordRepository(writer.database).sourceRecords.delete(
          source.id,
        ),
      ).toBe(true);
    });
    await phase('active');
    expect(screen.queryByText(editedTitle, hidden)).toBeNull();
  } finally {
    writer.close();
  }
}

export function seedCoveredRecordsMemory(
  database: SqlDatabase,
  id: string,
  before: string,
) {
  return new SqlCipherAgentMemoryStorage(database).append({
    id,
    text: 'Synthetic body',
    vector: new Float32Array([1]),
    tags: [],
    entities: [],
    importance: 0.5,
    createdAt: Date.parse(before),
    reinforcements: 0,
    meta: {
      memoryKey: id,
      kind: 'preference',
      provenance: { sourceIds: [], reviewState: 'user_confirmed' },
    },
  });
}
