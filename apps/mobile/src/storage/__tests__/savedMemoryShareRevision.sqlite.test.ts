import { createManualHistoryRepository, type SqlDatabase } from '@orot/storage';
import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import { ensureAgentMemorySchema } from '../agentMemorySchema';
import {
  installSavedMemoryShareRevision,
  savedMemoryShareRevision,
} from '../savedMemoryShareRevision';

declare const __dirname: string;
// Execute the shipping native queries against real storage migrations and
// production payloads. A separate host test checks the Objective-C adapter.
const header: string = require('node:fs').readFileSync(
  require('node:path').join(
    __dirname,
    '../../../ios/OrotMobile/SavedMemoryShareRead.h',
  ),
  'utf8',
);

function nativeQuery(name: string) {
  const value = header.split(name + ' = R"sql(')[1]?.split(')sql"')[0];
  if (!value) throw new Error('Missing native Memory query');
  return 'SELECT * FROM (' + value + ')';
}
const entry = {
  kind: 'note' as const,
  effectiveDate: { status: 'unknown' as const },
  title: 'Synthetic "title"',
  details: '합성 본문\nline 2',
};

async function setup(database: SqlDatabase) {
  await ensureAgentMemorySchema(database);
  await database.transaction(installSavedMemoryShareRevision);
  const history = createManualHistoryRepository(database);
  const first = await history.create(entry);
  const tip = await history.correct(first.id, {
    ...entry,
    details: 'Corrected synthetic value',
    correctionNote: 'Never include this note',
    effectiveDate: { status: 'known', date: '2026-01-04' },
  });
  const read = async (id: string) => {
    const result = await database.execute(nativeQuery('selection'), [id]);
    return result.rows.map(row => JSON.parse(String(Object.values(row)[0])));
  };
  const stamp = async () => {
    const result = await database.execute(nativeQuery('shareRevision'));
    return result.rows.flatMap(row => Object.values(row));
  };
  return { first, tip, read, stamp, history };
}

test('the native read starts at the exact tip and returns only root identity and its current title and details', () =>
  withMigratedDatabase(async ({ database }) => {
    const f = await setup(database);
    expect(await f.stamp()).toEqual([await savedMemoryShareRevision(database)]);
    expect(await f.read(f.first.id)).toEqual([]);
    expect(await f.read(f.tip.id)).toEqual([
      [f.first.id, f.tip.title, f.tip.details],
    ]);
    await database.execute(
      'INSERT INTO source_deletion_tombstones (source_id) VALUES (?)',
      [f.first.id],
    );
    expect(await f.read(f.tip.id)).toEqual([]);
  }));

test('the private receipt rolls back with unrelated work but rejects even byte-identical committed replacements', () =>
  withMigratedDatabase(async ({ database }) => {
    const f = await setup(database);
    const original = await savedMemoryShareRevision(database);
    const write =
      'UPDATE manual_history_entries SET payload_json=payload_json WHERE id=?';
    await database.transaction(async tx => {
      await tx.execute(write, [f.tip.id]);
      expect(await savedMemoryShareRevision(tx)).not.toBe(original);
      tx.rollback();
    });
    expect(await f.stamp()).toEqual([original]);
    await database.execute(write, [f.first.id]);
    const changed = await savedMemoryShareRevision(database);
    expect(changed).not.toEqual(original);
    await database.execute(
      'INSERT OR REPLACE INTO manual_history_entries SELECT * FROM manual_history_entries WHERE id=?',
      [f.tip.id],
    );
    expect(await f.stamp()).not.toEqual([changed]);
    await f.history.delete(f.tip.id);
    expect(await f.read(f.tip.id)).toEqual([]);
    await database.execute(
      'DROP TRIGGER temp.saved_memory_share_revision_UPDATE',
    );
    expect(await f.stamp()).toEqual([]);
  }));

test.each(['missing', 'inconsistent', 'removed', 'local-only'] as const)(
  'a %s source has no native selection',
  failure =>
    withMigratedDatabase(async ({ database }) => {
      const f = await setup(database);
      if (failure === 'missing')
        await database.execute(
          'DELETE FROM manual_history_entries WHERE id=?',
          [f.first.id],
        );
      if (failure === 'inconsistent')
        await database.execute(
          "UPDATE manual_history_entries SET payload_json=json_set(payload_json,'$.id','other') WHERE id=?",
          [f.first.id],
        );
      if (failure === 'removed')
        await database.execute(
          'INSERT INTO agent_memory_removed_sources VALUES (?)',
          [f.tip.id],
        );
      if (failure === 'local-only') {
        const notes = createManualHistoryRepository(database, {
          createId: () => 'conversation-local-memory:auto:synthetic',
        });
        const note = await notes.create(entry);
        expect(await f.read(note.id)).toEqual([]);
      } else expect(await f.read(f.tip.id)).toEqual([]);
    }),
);

it('a separate primary cannot prove the previous list, even for the same row identity', () =>
  withMigratedDatabase(async ({ database }) => {
    const first = await setup(database);
    const stamp = await first.stamp();
    await withMigratedDatabase(async ({ database: next }) => {
      await expect(savedMemoryShareRevision(next)).rejects.toThrow();
      await next.transaction(installSavedMemoryShareRevision);
      await createManualHistoryRepository(next, {
        createId: () => first.first.id,
      }).create(entry);
      expect(await savedMemoryShareRevision(next)).not.toEqual(stamp[0]);
    });
  }));

it('checks the complete correction chain even when it is longer than a list page', () =>
  withMigratedDatabase(async ({ database }) => {
    const { first, tip, history, read } = await setup(database);
    let current = tip;
    for (let i = 0; i < 65; i++)
      current = await history.correct(current.id, {
        ...entry,
        details: 'Correction ' + i,
      });
    expect(await read(current.id)).toEqual([
      [first.id, entry.title, current.details],
    ]);
    expect(await read(tip.id)).toEqual([]);
  }));
