import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { setupSummaryCatalogRevisions } from '../../storage/summaryCatalogRevisions';
import { listGeneratedReports } from '../catalog';
import { prepareOtherCatalogRemoval } from '../otherCatalogExclusions';

const table = 'symptom_summary_runs';
const time = '2035-01-01T00:00:00Z';
const body = (id: string) =>
  JSON.stringify({
    id,
    analysis: { hypotheses: [], presentation: 'symptom_summary' },
    sources: [],
    providerId: 'local',
    modelId: 'synthetic',
  });
const authority = {
  current: () => true,
  confirmProtected: async () => true,
};

test('canonical revision bootstrap is additive, idempotent, and never runs in catalog reads', async () => {
  const f = openSqliteTestDatabase(':memory:');
  try {
    await f.database.execute(
      `CREATE TABLE ${table} (id TEXT PRIMARY KEY, created_at TEXT, model_name TEXT, result_json TEXT)`,
    );
    await f.database.execute(
      'CREATE TABLE conversation_invalid_summaries (id TEXT PRIMARY KEY)',
    );
    await f.database.execute(
      'CREATE TABLE summary_period_policy (summary_id TEXT PRIMARY KEY,status TEXT)',
    );
    await f.database.execute(`INSERT INTO ${table} VALUES (?,?,?,?)`, [
      'before-update',
      time,
      'synthetic',
      body('before-update'),
    ]);
    const before = await listGeneratedReports(f.database, undefined, true);
    expect(before[0]?.removalVersion).toBeUndefined();
    const statements: string[] = [];
    const bootstrap = () =>
      f.database.transaction(tx =>
        setupSummaryCatalogRevisions({
          execute(sql, params) {
            statements.push(sql);
            return tx.execute(sql, params);
          },
        }),
      );
    await bootstrap();
    // One schema lookup and four metadata DDL statements. No payload scan or backfill.
    expect(statements).toHaveLength(5);
    expect(statements.slice(1).every(sql => sql.startsWith('CREATE'))).toBe(
      true,
    );
    statements.length = 0;
    await bootstrap();
    expect(statements).toEqual([
      expect.stringContaining('SELECT 1 FROM sqlite_master'),
    ]);
    await f.database.execute(`INSERT INTO ${table} VALUES (?,?,?,?)`, [
      'fresh',
      time,
      'synthetic',
      body('fresh'),
    ]);
    const read = {
      execute: jest.fn(f.database.execute),
      transaction: jest.fn(f.database.transaction),
    };
    const rows = await listGeneratedReports(read, undefined, true);
    expect(rows.find(row => row.id === 'before-update')?.removalVersion).toBe(
      '0',
    );
    expect(rows.find(row => row.id === 'fresh')?.removalVersion).toBe('1');
    expect(read.transaction).not.toHaveBeenCalled();
    expect(
      read.execute.mock.calls.every(([sql]) => /^SELECT\b/.test(sql.trim())),
    ).toBe(true);
  } finally {
    f.close();
  }
});

test('same-ID/date/type REPLACE and byte-for-byte ABA reject stale summary confirmation across reopen', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'orot-summary-catalog-'));
  const path = join(directory, 'records.sqlite');
  try {
    const f = openSqliteTestDatabase(path);
    try {
      await f.database.execute('PRAGMA recursive_triggers = OFF');
      await f.database.execute(
        `CREATE TABLE ${table} (id TEXT PRIMARY KEY, created_at TEXT, model_name TEXT, result_json TEXT)`,
      );
      await f.database.execute(
        'CREATE TABLE conversation_invalid_summaries (id TEXT PRIMARY KEY)',
      );
      await f.database.execute(
        'CREATE TABLE summary_period_policy (summary_id TEXT PRIMARY KEY,status TEXT)',
      );
      await f.database.execute(`INSERT INTO ${table} VALUES (?,?,?,?)`, [
        'a',
        time,
        'synthetic',
        body('a'),
      ]);
      await f.database.transaction(setupSummaryCatalogRevisions);
      const [initial] = await listGeneratedReports(f.database, undefined, true);
      if (!initial) throw new Error('Missing synthetic catalog receipt');
      const stale = await prepareOtherCatalogRemoval(
        f.database,
        initial,
        authority,
      );
      expect(stale).toBeDefined();
      await f.database.execute(
        `INSERT OR REPLACE INTO ${table} SELECT * FROM ${table} WHERE id='a'`,
      );
      expect(await stale?.()).toBe(false);
      const [replaced] = await listGeneratedReports(
        f.database,
        undefined,
        true,
      );
      if (!replaced) throw new Error('Missing replaced catalog receipt');
      expect(replaced).toMatchObject({
        key: initial.key,
        createdAt: time,
        kind: initial.kind,
        removalVersion: '1',
      });
      const aba = await prepareOtherCatalogRemoval(
        f.database,
        replaced,
        authority,
      );
      expect(aba).toBeDefined();
      await f.database.execute(
        `UPDATE ${table} SET model_name='revised' WHERE id='a'`,
      );
      await f.database.execute(
        `UPDATE ${table} SET model_name='synthetic' WHERE id='a'`,
      );
      expect(await aba?.()).toBe(false);
      const [current] = await listGeneratedReports(f.database, undefined, true);
      if (!current) throw new Error('Missing current catalog receipt');
      expect(current.removalVersion).toBe('3');
      expect(
        await (
          await prepareOtherCatalogRemoval(f.database, current, authority)
        )?.(),
      ).toBe(true);
    } finally {
      f.close();
    }
    const reopened = openSqliteTestDatabase(path);
    try {
      await reopened.database.execute('PRAGMA recursive_triggers = OFF');
      expect(await listGeneratedReports(reopened.database)).toEqual([]);
      expect(
        (await reopened.database.execute(`SELECT result_json FROM ${table}`))
          .rows,
      ).toEqual([{ result_json: body('a') }]);
      await reopened.database.execute(
        `INSERT OR REPLACE INTO ${table} SELECT * FROM ${table} WHERE id='a'`,
      );
      expect(
        await listGeneratedReports(reopened.database, undefined, true),
      ).toMatchObject([{ id: 'a', removalVersion: '4' }]);
    } finally {
      reopened.close();
    }
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
});
