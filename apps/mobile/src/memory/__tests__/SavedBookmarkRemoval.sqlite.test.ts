import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  mkdtempSync,
  rmSync,
  join,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import {
  readSavedBookmarkStamps,
  setupSavedBookmarkIncarnations,
} from '../../storage/savedBookmarkIncarnations';
import { readSavedBookmarkRemovalCatalog } from '../savedBookmarkRemoval';

const at = '2035-01-01T00:00:00.000Z';
const valid = { current: () => true, confirm: async () => true };

test.each([
  ['conversation_answer', 'saved_conversation_answer_refs', 'artifact_id'],
  ['health_summary', 'saved_health_summary_refs', 'artifact_id'],
  ['health_summary_section', 'saved_health_summary_sections', 'id'],
  ['daily', 'saved_generated_report_refs', 'artifact_id'],
  ['disease_possibilities', 'saved_disease_possibility_refs', 'summary_id'],
  [
    'conversation_disease_possibilities',
    'saved_conversation_possibility_refs',
    'artifact_id',
  ],
  ['visit_questions', 'saved_visit_question_refs', 'artifact_id'],
] as const)(
  'exact %s unlink survives reopen and rejects same-ID/same-date replacements',
  async (kind, table, field) => {
    const dir = mkdtempSync(join(tmpdir(), 'orot-bookmark-unlink-'));
    const path = join(dir, 'bookmarks.sqlite');
    const first = openSqliteTestDatabase(path);
    let owner = true;
    try {
      await first.database.execute('PRAGMA recursive_triggers = OFF');
      await first.database.execute(
        'CREATE TABLE original_reports (id TEXT PRIMARY KEY, body TEXT)',
      );
      await first.database.execute(
        "INSERT INTO original_reports VALUES ('saved-1','synthetic original')",
      );
      await first.database.execute(
        `CREATE TABLE ${table} (${field} TEXT PRIMARY KEY, saved_at TEXT)`,
      );
      const database = guardedNativeDatabase(first.database);
      const insert = (verb = 'INSERT') =>
        database.execute(`${verb} INTO ${table} VALUES (?,?)`, ['saved-1', at]);
      await insert();
      expect(await readSavedBookmarkStamps(database)).toEqual([]);
      await database.transaction(tx => setupSavedBookmarkIncarnations(tx));
      const read = async () =>
        (
          await database.execute(
            `SELECT ${field} AS artifactId,saved_at AS savedAt FROM ${table}`,
          )
        ).rows.map(row => ({
          artifactId: String(row.artifactId),
          savedAt: String(row.savedAt),
        }));
      const catalog = () =>
        readSavedBookmarkRemovalCatalog(
          database,
          () => owner,
          async () =>
            kind === 'conversation_answer'
              ? []
              : (await read()).map(row => ({
                  ...row,
                  ...(kind !== 'daily' ? { reportKind: kind } : {}),
                })),
          async () => (kind === 'conversation_answer' ? read() : []),
        );
      const offered = async () => {
        const listing = await catalog();
        return (listing.answers[0] ?? listing.generated[0])?.unlinkBookmark;
      };
      const stale = await offered();
      expect(stale).toBeDefined();
      await insert('INSERT OR REPLACE');
      expect(await stale?.(valid)).toBe(false);
      const renewed = await offered();
      expect(renewed).toBeDefined();
      let checks = 0;
      expect(
        await renewed?.({
          current: () => true,
          confirm: async () => ++checks < 3,
        }),
      ).toBe(false);
      expect(await read()).toHaveLength(1);
      const exact = await offered();
      expect(await exact?.(valid)).toBe(true);
      expect(await read()).toHaveLength(0);
      owner = false;
      expect(await exact?.(valid)).toBe(false);
    } finally {
      first.close();
    }
    const reopened = openSqliteTestDatabase(path);
    try {
      expect(
        (await reopened.database.execute('SELECT * FROM original_reports'))
          .rows,
      ).toEqual([{ id: 'saved-1', body: 'synthetic original' }]);
      expect(
        (await reopened.database.execute(`SELECT * FROM ${table}`)).rows,
      ).toEqual([]);
      const retained = await reopened.database.execute(
        'SELECT incarnation FROM saved_bookmark_incarnations',
      );
      expect(retained.rows[0]?.incarnation).toBeGreaterThan(1);
    } finally {
      reopened.close();
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

test('a retired unlink rolls back before independent notification completion on the same guarded owner', async () => {
  const first = openSqliteTestDatabase(':memory:');
  const table = 'saved_conversation_answer_refs';
  let captureRemoval = false;
  let current = true;
  let notifications = 0;
  let deleted!: () => void;
  let release!: () => void;
  const afterDelete = new Promise<void>(resolve => {
    deleted = resolve;
  });
  const held = new Promise<void>(resolve => {
    release = resolve;
  });
  const exact = guardedNativeDatabase(
    {
      ...first.database,
      async execute(statement, parameters = []) {
        if (statement.startsWith('UPDATE synthetic_notification'))
          notifications++;
        return first.database.execute(statement, parameters);
      },
    },
    undefined,
    async (run, receipt) => {
      try {
        await first.database.transaction(tx =>
          run({
            ...tx,
            async execute(statement, parameters) {
              const result = await tx.execute(statement, parameters);
              if (
                captureRemoval &&
                statement.startsWith('DELETE FROM ' + table)
              ) {
                deleted();
                await held;
              }
              return result;
            },
          }),
        );
        receipt('committed');
      } catch (error) {
        receipt('rolled_back');
        throw error;
      }
    },
  );
  try {
    await exact.execute(
      `CREATE TABLE ${table} (artifact_id TEXT PRIMARY KEY, saved_at TEXT)`,
    );
    await exact.execute(`INSERT INTO ${table} VALUES (?,?)`, ['saved', at]);
    await exact.execute(
      'CREATE TABLE synthetic_notification (status TEXT NOT NULL)',
    );
    await exact.execute(
      "INSERT INTO synthetic_notification VALUES ('pending')",
    );
    await exact.transaction(tx => setupSavedBookmarkIncarnations(tx));
    const list = async () => [{ artifactId: 'saved', savedAt: at }];
    const offer = (
      await readSavedBookmarkRemovalCatalog(
        exact,
        () => current,
        async () => [],
        list,
      )
    ).answers[0]?.unlinkBookmark;
    expect(offer).toBeDefined();
    captureRemoval = true;
    const removal = offer?.(valid);
    await afterDelete;
    const notification = exact.execute(
      "UPDATE synthetic_notification SET status='complete'",
    );
    expect(notifications).toBe(0);
    current = false;
    release();
    expect(await removal).toBe(false);
    expect((await notification).rowsAffected).toBe(1);
    expect(notifications).toBe(1);
    expect(
      (await exact.execute(`SELECT artifact_id FROM ${table}`)).rows,
    ).toEqual([{ artifact_id: 'saved' }]);
    expect(
      (await exact.execute('SELECT status FROM synthetic_notification')).rows,
    ).toEqual([{ status: 'complete' }]);
  } finally {
    release();
    first.close();
  }
});

test('a second retired cold catalog cohort stays inert; it is never certified by fresh stamps', async () => {
  const f = openSqliteTestDatabase(':memory:');
  const owner = guardedNativeDatabase(f.database);
  try {
    await owner.execute(
      'CREATE TABLE saved_conversation_answer_refs (artifact_id TEXT PRIMARY KEY,saved_at TEXT)',
    );
    await owner.execute(
      'INSERT INTO saved_conversation_answer_refs VALUES (?,?)',
      ['exact', at],
    );
    await owner.transaction(tx => setupSavedBookmarkIncarnations(tx));
    let reads = 0;
    const result = await readSavedBookmarkRemovalCatalog(
      owner,
      () => true,
      async () => {
        reads++;
        // replacing the exact answer identity or initiating a writer in the catalog.
        await owner.execute(
          `CREATE TABLE synthetic_existing_writer_${reads} (id INTEGER)`,
        );
        return [];
      },
      async () => [{ artifactId: 'exact', savedAt: at }],
    );
    expect(reads).toBe(2);
    expect(result.answers).toEqual([
      { artifactId: 'exact', savedAt: at, unlinkBookmark: undefined },
    ]);
  } finally {
    f.close();
  }
});
