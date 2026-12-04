import type { SqlDatabase } from '@orot/storage';
import { createAgentMemory, listSavedMemories } from '@orot/agent-memory';
import { openLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { readHistoricalSavedMemory } from '../../storage/readHistoricalSavedMemory';
import {
  checkProtection,
  historicalMemoryFixture,
  nativeListeners,
  resetHistoricalProtectionMock,
} from '../testSupport/historicalMemoryFixture';

jest.mock('../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../../ragConversation/conversationExecutionNative');
jest.mock('@orot/agent-memory', () => ({
  ...jest.requireActual('@orot/agent-memory'),
  createAgentMemory: jest.fn(() => {
    throw new Error('Historical read cannot open a model engine.');
  }),
}));

function barrier() {
  let release!: () => void;
  const promise = new Promise<void>(resolve => {
    release = resolve;
  });
  return { promise, release };
}

beforeEach(resetHistoricalProtectionMock);

test.each([
  'unchanged',
  'revoked',
  'lock and unlock',
  'owner replaced',
] as const)(
  'reproves retained text only after a write overlapping the first snapshot settles: %s',
  async scenario => {
    const fixture = await historicalMemoryFixture(true);
    const confirming = barrier();
    const confirm = barrier();
    const writing = barrier();
    const commit = barrier();
    let read: ReturnType<typeof readHistoricalSavedMemory> | undefined;
    let writer: ReturnType<SqlDatabase['execute']> | undefined;
    try {
      await fixture.storage.listUnavailableMetadata();
      await fixture.db.execute('CREATE TABLE synthetic_overlap(value INTEGER)');
      await fixture.db.execute('INSERT INTO synthetic_overlap VALUES(0)');
      const statement =
        scenario === 'revoked'
          ? 'INSERT INTO source_deletion_tombstones(source_id) VALUES (?)'
          : 'UPDATE synthetic_overlap SET value=1';
      let snapshotReads = 0;
      const database = guardedNativeDatabase<SqlDatabase>({
        async execute(query, parameters) {
          if (query === statement) {
            writing.release();
            await commit.promise;
          }
          return fixture.db.execute(query, parameters);
        },
        async transaction(operation) {
          snapshotReads += 1;
          await fixture.db.transaction(operation);
          if (snapshotReads === 1) {
            // Hold delivery of the first snapshot while a write overlaps it.
            confirming.release();
            await confirm.promise;
          }
        },
      });
      jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(database);
      const presented = jest.fn();
      read = readHistoricalSavedMemory(fixture.id).then(value => {
        presented(value);
        return value;
      });
      await confirming.promise;
      // Retire the first witness without letting this same-owner write settle.
      writer = database.execute(
        statement,
        scenario === 'revoked' ? [fixture.sourceId] : [],
      );
      await writing.promise;
      confirm.release();
      await new Promise<void>(resolve => setImmediate(resolve));
      expect(presented).not.toHaveBeenCalled();
      // A lock notification is not a data change and does not cancel.
      if (scenario === 'lock and unlock')
        for (const notify of nativeListeners) {
          notify({ kind: 'protectedData', available: false });
          notify({ kind: 'protectedData', available: true });
        }
      if (scenario === 'owner replaced') {
        // A new handle can read the same retained bytes but cannot continue
        // proof on behalf of the database owner that began the request.
        jest
          .mocked(openLocalAgentMemoryDatabase)
          .mockResolvedValue(guardedNativeDatabase(fixture.db));
      }
      commit.release();
      await writer;
      await expect(read).resolves.toEqual(
        scenario === 'unchanged' || scenario === 'lock and unlock'
          ? {
              id: fixture.id,
              createdAt: fixture.retained.createdAt,
              text: fixture.retained.text,
            }
          : null,
      );
      expect(createAgentMemory).not.toHaveBeenCalled();
      expect(checkProtection).not.toHaveBeenCalled();
      if (scenario === 'owner replaced') expect(snapshotReads).toBe(1);
      if (scenario === 'unchanged') {
        // Settlement grants local display only. It must not turn the saved
        // snapshot into current source evidence or an eligible recall row.
        await expect(fixture.requireCurrentEvidence()).rejects.toThrow(
          'parent',
        );
        expect(await listSavedMemories(fixture.storage)).toEqual([]);
      }
      expect(
        (
          await fixture.db.execute(
            'SELECT record_json FROM agent_memory_records',
          )
        ).rows,
      ).toEqual([{ record_json: fixture.raw }]);
    } finally {
      confirm.release();
      commit.release();
      await Promise.allSettled([read, writer]);
      fixture.close();
    }
  },
);
