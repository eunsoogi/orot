import {
  createRecordRepository,
  localConversationMemoryIdPrefix,
  runMigrations,
} from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { listRecentMaterial } from '../../generatedReports/catalog';
import { subscribeLocalSourceDeletion } from '../../storage/localDataClearEvents';
import {
  isCurrentLocalAgentMemoryDatabase,
  isCurrentLocalRecordRepository,
  openLocalAgentMemoryDatabase,
  openLocalStorage,
} from '../../storage/secureDatabase';
import { openLocalCurrentHistoryDeletion } from '../localRepository';

jest.mock('../../storage/secureDatabase', () => ({
  openLocalStorage: jest.fn(),
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalRecordRepository: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));

test('deleting a Saved Memory note notifies source-deletion subscribers and removes it from Recent Records', async () => {
  const connection = openSqliteTestDatabase(':memory:');
  const notified: Array<string | undefined> = [];
  const unsubscribe = subscribeLocalSourceDeletion(source => {
    notified.push(source);
  });
  try {
    await runMigrations(connection.database);
    const repository = createRecordRepository(connection.database);
    jest.mocked(openLocalStorage).mockResolvedValue(repository);
    jest
      .mocked(openLocalAgentMemoryDatabase)
      .mockResolvedValue(connection.database);
    jest.mocked(isCurrentLocalRecordRepository).mockReturnValue(true);
    jest.mocked(isCurrentLocalAgentMemoryDatabase).mockReturnValue(true);

    const target = await repository.manualHistory.create({
      kind: 'note',
      title: 'Target note',
      details: 'Synthetic target',
      effectiveDate: { status: 'unknown' },
      recordedAt: '2035-01-02T00:00:00.000Z',
    });
    const peer = await repository.manualHistory.create({
      kind: 'note',
      title: 'Peer note',
      details: 'Synthetic peer',
      effectiveDate: { status: 'unknown' },
      recordedAt: '2035-01-01T00:00:00.000Z',
    });
    const targetId = `${localConversationMemoryIdPrefix}target-note`;
    const peerId = `${localConversationMemoryIdPrefix}peer-note`;
    await connection.database.execute(
      "UPDATE manual_history_entries SET id = ?, payload_json = json_set(payload_json, '$.id', ?) WHERE id = ?",
      [targetId, targetId, target.id],
    );
    await connection.database.execute(
      "UPDATE manual_history_entries SET id = ?, payload_json = json_set(payload_json, '$.id', ?) WHERE id = ?",
      [peerId, peerId, peer.id],
    );

    expect(
      (await listRecentMaterial(connection.database)).map(row => row.id).sort(),
    ).toEqual([`manual-history:${peerId}`, `manual-history:${targetId}`]);

    const deletion = await openLocalCurrentHistoryDeletion();
    await expect(deletion.deleteCurrent(targetId, () => false)).rejects.toThrow(
      'Selected history action retired.',
    );
    expect(notified).toEqual([]);

    expect(await deletion.deleteCurrent(targetId, () => true)).toBe(true);
    expect(notified).toEqual(['local']);
    expect(
      (await listRecentMaterial(connection.database)).map(row => row.id),
    ).toEqual([`manual-history:${peerId}`]);
  } finally {
    unsubscribe();
    connection.close();
  }
});
