import {
  prepareBorrowedDatabase,
  withMigratedConnection,
} from '../../../test-support/withMigratedDatabase';
import { createRecordRepository, listRecentSourcePage } from '@orot/storage';
import { readCommittedRecentSourcePage } from '../committedRecentSourcePage';
import { openInterleavableRecentSourceDatabase } from '../testSupport/interleavableRecentSourceDatabase';

const fixture = {
  id: 'synthetic-import',
  sourceKind: 'medical_document' as const,
  ingestedAt: '2026-11-22T09:31:00.000Z',
  title: 'Synthetic imported file',
  provenance: { origin: 'imported' as const, sourceRecordIds: [] },
  reviewState: { status: 'unreviewed' as const },
};

test.each(['rollback', 'commit'] as const)(
  'a direct same-handle SELECT can see a held write; the Recent Records reader waits for %s',
  async action => {
    const f = openInterleavableRecentSourceDatabase();
    let entered!: () => void;
    let release!: () => void;
    const inserted = new Promise<void>(done => {
      entered = done;
    });
    const hold = new Promise<void>(done => {
      release = done;
    });
    try {
      await prepareBorrowedDatabase(f.database);
      const records = createRecordRepository(f.database);
      const aborted = new Error('Synthetic import rollback.');
      const writer = records
        .transaction(async tx => {
          await tx.put('source_record', fixture);
          entered();
          await hold;
          if (action === 'rollback') throw aborted;
        })
        .catch(error => {
          expect(error).toBe(aborted);
        });
      await inserted;
      // Positive control: the old direct path sees the same uncommitted writer row.
      expect(
        (await listRecentSourcePage(f.database)).map(row => row.id),
      ).toEqual([fixture.id]);
      const published = jest.fn();
      const committed = readCommittedRecentSourcePage(f.database).then(
        published,
      );
      await new Promise<void>(resolve => setImmediate(resolve));
      expect(published).not.toHaveBeenCalled();
      release();
      await writer;
      await committed;
      expect(published).toHaveBeenCalledTimes(1);
      expect(published).toHaveBeenCalledWith(
        action === 'commit'
          ? [
              {
                id: fixture.id,
                kind: fixture.sourceKind,
                createdAt: fixture.ingestedAt,
                title: fixture.title,
              },
            ]
          : [],
      );
    } finally {
      release();
      f.close();
    }
  },
);

// A held direct startup statement neither fails the first media page nor
// makes it wait for writer settlement and an owner recheck: the page is one
// committed transaction and shows its rows. (Replaces the former deferral,
// owner-recheck and 2.5 s budget cases, whose writer waits were removed.)
test('a held direct startup PRAGMA does not fail or defer the first media page', async () => {
  let entered!: () => void;
  let release!: () => void;
  const dispatched = new Promise<void>(done => {
    entered = done;
  });
  const held = new Promise<void>(done => {
    release = done;
  });
  const f = openInterleavableRecentSourceDatabase(query => {
    if (query !== 'PRAGMA temp_store = MEMORY') return;
    entered();
    return held;
  });
  let drainStartup: Promise<unknown> | undefined;
  try {
    await prepareBorrowedDatabase(f.database);
    await createRecordRepository(f.database).put('source_record', fixture);
    const startup = f.database.execute('PRAGMA temp_store = MEMORY');
    drainStartup = startup;
    await dispatched;
    const check = jest.fn(async () => true);
    await expect(
      readCommittedRecentSourcePage(f.database, undefined, undefined, check),
    ).resolves.toEqual([
      {
        id: fixture.id,
        kind: fixture.sourceKind,
        createdAt: fixture.ingestedAt,
        title: fixture.title,
      },
    ]);
    expect(check).not.toHaveBeenCalled();
  } finally {
    release();
    await Promise.allSettled([drainStartup]);
    f.close();
  }
});

test('a cancelled owner reads no media page', async () => {
  const f = openInterleavableRecentSourceDatabase();
  const owner = new AbortController();
  await withMigratedConnection(f, async () => {
    await createRecordRepository(f.database).put('source_record', fixture);
    owner.abort();
    await expect(
      readCommittedRecentSourcePage(f.database, undefined, owner.signal),
    ).resolves.toEqual([]);
  });
});
