import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { completeCanonicalLocalStorageSetup } from '../canonicalLocalStorageSetup';
import { openFinalSaveSqlite } from '../testSupport/finalSaveSqlite';
import {
  installRecentAgentMemoryTapSchema,
  readRecentAgentMemoryTapSchema,
} from '../recentAgentMemoryTapSchema';
import { canonicalFixture } from '../testSupport/scopedDerivedCounterFixture';
import { memoryRecord } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { SqlCipherAgentMemoryStorage } from '../agentMemoryStorage';
import { confirmAgentMemoryEvidenceIncarnation } from '../agentMemoryEvidenceIncarnation';

test.each([false, true])(
  'the actual model memory reader owns a row incarnation, not the unrelated global record epoch (linked=%s)',
  async linked => {
    const f = await canonicalFixture();
    try {
      const storage = new SqlCipherAgentMemoryStorage(f.database);
      const seedRecord = memoryRecord(2);
      const initial = linked
        ? seedRecord
        : {
            ...seedRecord,
            meta: {
              ...seedRecord.meta,
              provenance: { reviewState: 'user_confirmed', sourceIds: [] },
            },
          };
      const unrelated = memoryRecord(3);
      await storage.append(initial);
      const [selected] = await storage.load(true);
      const signal = new AbortController();
      expect(selected?.id).toBe(initial.id);
      expect(
        await confirmAgentMemoryEvidenceIncarnation(selected!, signal.signal),
      ).toBe(true);
      await storage.append(unrelated);
      expect(
        await confirmAgentMemoryEvidenceIncarnation(selected!, signal.signal),
      ).toBe(true);
      await storage.append({
        ...initial,
        text: 'Synthetic changed memory text.',
      });
      await storage.append(initial);
      expect(
        (await storage.listRecords()).find(record => record.id === initial.id),
      ).toEqual(initial);
      expect(
        await confirmAgentMemoryEvidenceIncarnation(selected!, signal.signal),
      ).toBe(false);
      const fresh = (await storage.load(true)).find(
        record => record.id === initial.id,
      )!;
      expect(
        await confirmAgentMemoryEvidenceIncarnation(fresh, signal.signal),
      ).toBe(true);
      signal.abort();
      expect(
        await confirmAgentMemoryEvidenceIncarnation(fresh, signal.signal),
      ).toBe(false);
    } finally {
      f.close();
    }
  },
);

test('a decoded ID from another physical memory row cannot borrow its incarnation stamp', async () => {
  const f = await canonicalFixture();
  try {
    const storage = new SqlCipherAgentMemoryStorage(f.database);
    const initial = memoryRecord(2);
    await storage.append(initial);
    const { rows } = await f.database.execute(
      'SELECT record_json FROM agent_memory_records WHERE id=?',
      [initial.id],
    );
    const serialized = JSON.stringify({
      ...JSON.parse(String(rows[0]?.record_json)),
      text: 'Synthetic mismatched physical row.',
    });
    await f.database.execute(
      'INSERT INTO agent_memory_records (id,record_json) VALUES (?,?)',
      ['other-physical-row', serialized],
    );
    const loaded = await storage.load(true);
    const valid = loaded.find(record => record.text === initial.text)!;
    const differentPhysical = loaded.find(
      record => record.text === 'Synthetic mismatched physical row.',
    )!;
    expect(valid.id).toBe(differentPhysical.id);
    const signal = new AbortController().signal;
    expect(await confirmAgentMemoryEvidenceIncarnation(valid, signal)).toBe(
      true,
    );
    await storage.append(memoryRecord(3));
    expect(await confirmAgentMemoryEvidenceIncarnation(valid, signal)).toBe(
      true,
    );
    expect(
      await confirmAgentMemoryEvidenceIncarnation(differentPhysical, signal),
    ).toBe(false);
  } finally {
    f.close();
  }
});

test('canonical enrollment gives restored non-Recent memory an original row stamp without changing eligibility', async () => {
  const f = openFinalSaveSqlite(true);
  try {
    await prepareBorrowedDatabase(f.database);
    const storage = new SqlCipherAgentMemoryStorage(f.database);
    const initial = memoryRecord(2);
    await storage.append(initial);
    await f.database.execute(
      'UPDATE agent_memory_records SET recent_metadata_version=NULL,recent_created_at_ms=NULL,recent_legacy_pending=1 WHERE id=?',
      [initial.id],
    );
    const before = await f.database.execute(
      'SELECT record_json,recent_metadata_version,recent_created_at_ms,recent_legacy_pending FROM agent_memory_records WHERE id=?',
      [initial.id],
    );
    await completeCanonicalLocalStorageSetup(
      f.database,
      createRecordRepository(f.database),
      () => true,
    );
    const after = await f.database.execute(
      'SELECT record_json,recent_metadata_version,recent_created_at_ms,recent_legacy_pending FROM agent_memory_records WHERE id=?',
      [initial.id],
    );
    expect(after.rows).toEqual(before.rows);
    const [selected] = await storage.load(true);
    const signal = new AbortController().signal;
    expect(selected?.id).toBe(initial.id);
    await storage.append(memoryRecord(3));
    expect(await confirmAgentMemoryEvidenceIncarnation(selected!, signal)).toBe(
      true,
    );
    await storage.append({ ...initial, text: 'Synthetic replacement body.' });
    await storage.append(initial);
    expect(await confirmAgentMemoryEvidenceIncarnation(selected!, signal)).toBe(
      false,
    );
  } finally {
    f.close();
  }
});
async function memoryStamp(database: SqlDatabase, id: string) {
  return (
    await database.execute(
      'SELECT stamp FROM agent_memory_recent_tap_v1 WHERE id=?',
      [id],
    )
  ).rows;
}
async function memorySequence(database: SqlDatabase) {
  return (
    await database.execute(
      'SELECT value FROM agent_memory_recent_tap_sequence_v1',
    )
  ).rows;
}

test('existing exact catalog enrolls missing legacy stamps once without resurrecting old evidence or replacing other stamps', async () => {
  const f = await canonicalFixture();
  try {
    const storage = new SqlCipherAgentMemoryStorage(f.database);
    const initial = memoryRecord(2);
    const unrelated = memoryRecord(3);
    await storage.append(unrelated);
    await storage.append(initial);
    const selected = (await storage.load(true)).find(
      record => record.id === initial.id,
    )!;
    const signal = new AbortController().signal;
    const untouched = await memoryStamp(f.database, unrelated.id);
    const previous = (await memorySequence(f.database))[0]?.value;
    expect((await memoryStamp(f.database, initial.id))[0]?.stamp).toBe(
      previous,
    );
    // An older complete schema could have omitted a non-Recent row's stamp.
    // Never reuse the old incarnation value, even if its row is unchanged.
    await f.database.execute(
      'DELETE FROM agent_memory_recent_tap_v1 WHERE id=?',
      [initial.id],
    );
    await f.database.transaction(installRecentAgentMemoryTapSchema);
    expect((await memoryStamp(f.database, initial.id))[0]?.stamp).toBe(
      Number(previous) + 1,
    );
    expect(await memoryStamp(f.database, unrelated.id)).toEqual(untouched);
    expect(await confirmAgentMemoryEvidenceIncarnation(selected, signal)).toBe(
      false,
    );
    const fresh = (await storage.load(true)).find(
      record => record.id === initial.id,
    )!;
    const before = await memorySequence(f.database);
    await f.database.transaction(installRecentAgentMemoryTapSchema);
    expect(await memorySequence(f.database)).toEqual(before);
    await storage.append(memoryRecord(4));
    expect(await confirmAgentMemoryEvidenceIncarnation(fresh, signal)).toBe(
      true,
    );
  } finally {
    f.close();
  }
});

test.each(['counter', 'catalog'])(
  'unproved existing %s cannot enroll a missing legacy memory stamp',
  async unproved => {
    const f = await canonicalFixture();
    try {
      const storage = new SqlCipherAgentMemoryStorage(f.database);
      const initial = memoryRecord(2);
      await storage.append(initial);
      await storage.append(memoryRecord(3));
      await f.database.execute(
        'DELETE FROM agent_memory_recent_tap_v1 WHERE id=?',
        [initial.id],
      );
      // Neither a counter behind a real stamp nor a lookalike trigger is authority.
      if (unproved === 'counter')
        await f.database.execute(
          'UPDATE agent_memory_recent_tap_sequence_v1 SET value=1',
        );
      else {
        await f.database.execute(
          'DROP TRIGGER agent_memory_recent_tap_rewrite',
        );
        await f.database.execute(
          'CREATE TRIGGER agent_memory_recent_tap_rewrite AFTER UPDATE OF id, record_json ON agent_memory_records BEGIN SELECT 1; END',
        );
      }
      const before = await memorySequence(f.database);
      const schema = await readRecentAgentMemoryTapSchema(f.database);
      await f.database.transaction(installRecentAgentMemoryTapSchema);
      expect(await memoryStamp(f.database, initial.id)).toEqual([]);
      expect(await memorySequence(f.database)).toEqual(before);
      expect((await readRecentAgentMemoryTapSchema(f.database)).rows).toEqual(
        schema.rows,
      );
    } finally {
      f.close();
    }
  },
);
