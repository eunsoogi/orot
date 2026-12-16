import { runMigrations } from '@orot/storage';
import { createHealthEvidenceTestDatabase } from '../testSupport/localEvidenceTestSupport';
import { findEvidenceIdentifiers } from '../evidenceCandidates';

test('identifies every embedded source beyond the old redaction count ceiling', async () => {
  const { database, close } = createHealthEvidenceTestDatabase();
  try {
    await runMigrations(database);
    const at = '2026-11-17T00:00:00.000Z';
    await database.execute(
      `INSERT INTO symptom_entries (id, effective_at, recorded_at, ingested_at, payload_json)
      WITH RECURSIVE n(value) AS (SELECT 1 UNION ALL SELECT value + 1 FROM n WHERE value < 1100)
      SELECT 'source-' || value, ?, ?, ?, '{}' FROM n`,
      [at, at, at],
    );
    const ids = Array.from(
      { length: 1100 },
      (_, index) => `source-${index + 1}`,
    );
    const found = await findEvidenceIdentifiers(database, ids.join(';'));
    expect(new Set(found)).toEqual(new Set(ids));
    const controller = new AbortController();
    controller.abort();
    await expect(
      findEvidenceIdentifiers(database, ids.join(';'), controller.signal),
    ).rejects.toThrow('cancelled');
  } finally {
    close();
  }
});

test('preserves exact substring redaction on both sides of the strategy threshold', async () => {
  const { database, close } = createHealthEvidenceTestDatabase();
  const ids = ['진료', '진료 / 기록', '외부:문자🔹', '문자🔹'];
  try {
    await runMigrations(database);
    const at = '2026-11-17T00:00:00.000Z';
    for (const id of ids) {
      await database.execute(
        'INSERT INTO symptom_entries (id, effective_at, recorded_at, ingested_at, payload_json) VALUES (?, ?, ?, ?, ?)',
        [id, at, at, at, '{}'],
      );
    }
    const text = '원문: 진료 / 기록, 외부:문자🔹, unrelated.';
    expect(new Set(await findEvidenceIdentifiers(database, text))).toEqual(
      new Set(ids),
    );
    await database.execute(
      `INSERT INTO symptom_entries (id, effective_at, recorded_at, ingested_at, payload_json)
      WITH RECURSIVE n(value) AS (SELECT 1 UNION ALL SELECT value + 1 FROM n WHERE value < 1021)
      SELECT 'unrelated synthetic UTF-8 id ' || value, ?, ?, ?, '{}' FROM n`,
      [at, at, at],
    );
    const lookup = jest.spyOn(database, 'execute');
    const found = await findEvidenceIdentifiers(database, text);
    const plans = lookup.mock.calls;
    lookup.mockRestore();
    const exhaustive = await database.execute(
      'SELECT id FROM symptom_entries WHERE instr(?, id) > 0',
      [text],
    );
    expect(new Set(found)).toEqual(new Set(exhaustive.rows.map(row => row.id)));
    const symptomBatch = plans.find(([sql]) =>
      sql.includes('SELECT count(*) FROM symptom_entries'),
    );
    if (!symptomBatch) throw Error('Exact identifier batch was not executed.');
    const plan = await database.execute(
      `EXPLAIN QUERY PLAN ${symptomBatch[0]}`,
      symptomBatch[1],
    );
    expect(plan.rows.map(row => row.detail).join('\n')).toMatch(
      /SEARCH r USING COVERING INDEX sqlite_autoindex_symptom_entries_1 \(id=\?\)/,
    );
    const abort = new AbortController();
    const execute = database.execute.bind(database);
    const abortedRead = jest
      .spyOn(database, 'execute')
      .mockImplementationOnce(async (...args) => {
        const result = await execute(...args);
        abort.abort();
        return result;
      });
    await expect(
      findEvidenceIdentifiers(database, text, abort.signal),
    ).rejects.toThrow('cancelled');
    expect(abortedRead).toHaveBeenCalledTimes(1);
    abortedRead.mockRestore();
  } finally {
    close();
  }
});
