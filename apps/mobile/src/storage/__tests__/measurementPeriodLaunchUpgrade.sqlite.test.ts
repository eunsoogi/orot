import '../../../test-support/mocks/deviceKeychain';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { completeCanonicalLocalStorageSetup } from '../canonicalLocalStorageSetup';
import { guardedNativeDatabase } from '../protectedReadEpoch';

const scopeIndexes = `SELECT name, tbl_name, sql FROM sqlite_master
  WHERE type = 'index' AND sql LIKE '%(topic, from_key, to_key)%' ORDER BY name`;
const kindTriggers = `SELECT name, sql FROM sqlite_master
  WHERE type = 'trigger' AND sql LIKE '%measurement:%' ORDER BY name`;
const read = async (db: SqlDatabase, query: string) =>
  (await db.execute(query)).rows;

/** Open the synthetic file through the app's own protected startup. */
async function launch(path: string) {
  const source = openSqliteTestDatabase(path);
  const db = guardedNativeDatabase(source.database);
  await prepareBorrowedDatabase(db);
  await completeCanonicalLocalStorageSetup(
    db,
    createRecordRepository(db),
    () => true,
  );
  return { db, close: source.close };
}

test('an app update restores every per-kind trigger and all six period indexes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'orot-measurement-kinds-'));
  const path = join(dir, 'synthetic.db');
  try {
    const fresh = await launch(path);
    const indexes = await read(fresh.db, scopeIndexes);
    const triggers = await read(fresh.db, kindTriggers);
    expect(indexes.map(row => row.tbl_name).sort()).toEqual([
      'conversation_artifact_periods',
      'conversation_voice_delivery_periods',
      'research_artifact_periods',
      'saved_memory_periods',
      'symptom_summary_periods',
      'visit_question_periods',
    ]);
    const names = triggers.map(row => String(row.name));
    for (const owner of [
      'generated_conversation',
      'generated_summary',
      'generated_research',
      'voice_delivery',
      'reviewed_memory',
      'visit_question',
    ])
      expect(names).toContain(
        `period_record_deleted_${owner}_health_observations`,
      );
    expect(names).toContain('tool_period_health_observations_delete');

    // An earlier build has the same names without the per-kind condition.
    for (const { name } of indexes)
      await fresh.db.execute(`DROP INDEX ${String(name)}`);
    for (const { name, sql } of triggers) {
      await fresh.db.execute(`DROP TRIGGER ${String(name)}`);
      await fresh.db.execute(
        String(sql).replaceAll('measurement:', 'earlier-build:'),
      );
    }
    expect(await read(fresh.db, kindTriggers)).toEqual([]);
    fresh.close();

    const updated = await launch(path);
    expect(await read(updated.db, scopeIndexes)).toEqual(indexes);
    expect(await read(updated.db, kindTriggers)).toEqual(triggers);
    updated.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
