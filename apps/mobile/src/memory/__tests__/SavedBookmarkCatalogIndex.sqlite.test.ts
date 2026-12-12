import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { setupSavedBookmarkIncarnations } from '../../storage/savedBookmarkIncarnations';
import { readSavedBookmarkRemovalCatalog } from '../savedBookmarkRemoval';

test('bookmark projection keeps order and exact kind, identity and save date together', async () => {
  const fixture = openSqliteTestDatabase(':memory:');
  try {
    const db = guardedNativeDatabase(fixture.database);
    for (const table of [
      'saved_generated_report_refs',
      'saved_conversation_answer_refs',
    ]) {
      await db.execute(
        `CREATE TABLE ${table} (artifact_id TEXT PRIMARY KEY, saved_at TEXT)`,
      );
    }
    await db.transaction(tx => setupSavedBookmarkIncarnations(tx));
    const at = '2026-01-01T00:00:00Z';
    await db.execute('INSERT INTO saved_generated_report_refs VALUES (?,?)', [
      'synthetic-shared',
      at,
    ]);
    await db.execute(
      'INSERT INTO saved_conversation_answer_refs VALUES (?,?)',
      ['synthetic-shared', at],
    );
    const exact = { artifactId: 'synthetic-shared', savedAt: at };
    const wrongDate = { ...exact, savedAt: at + 'different' };
    const wrongId = { ...exact, artifactId: 'synthetic-unavailable' };
    const catalog = await readSavedBookmarkRemovalCatalog(
      db,
      () => true,
      async () => [wrongDate, exact, wrongId, exact],
      async () => [exact, wrongDate],
    );
    expect(catalog.generated.map(row => row.artifactId)).toEqual([
      wrongDate.artifactId,
      exact.artifactId,
      wrongId.artifactId,
      exact.artifactId,
    ]);
    expect(catalog.generated.map(row => !!row.unlinkBookmark)).toEqual([
      false,
      true,
      false,
      true,
    ]);
    expect(catalog.answers.map(row => !!row.unlinkBookmark)).toEqual([
      true,
      false,
    ]);
    const authority = { current: () => true, confirm: async () => true };
    expect(await catalog.answers[0]?.unlinkBookmark?.(authority)).toBe(true);
    expect(
      (await db.execute('SELECT artifact_id FROM saved_generated_report_refs'))
        .rows,
    ).toEqual([{ artifact_id: exact.artifactId }]);
    expect(
      (
        await db.execute(
          'SELECT artifact_id FROM saved_conversation_answer_refs',
        )
      ).rows,
    ).toEqual([]);
  } finally {
    fixture.close();
  }
});
