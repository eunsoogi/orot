import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { createRecordRepository } from '@orot/storage';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { completeCanonicalLocalStorageSetup } from '../canonicalLocalStorageSetup';
import { guardedNativeDatabase } from '../protectedReadEpoch';
import { setupVisitQuestionPeriods } from '../visitQuestionPeriods';

/** Opens the synthetic file as an app launch does: a new connection, the
 * migrations, then the canonical app-level setup on the guarded owner. */
async function launch(path: string) {
  const source = openSqliteTestDatabase(path);
  const owner = guardedNativeDatabase(source.database);
  await prepareBorrowedDatabase(owner);
  const read = async (statement: string) =>
    (await owner.execute(statement)).rows;
  return {
    owner,
    close: () => source.close(),
    setup: () =>
      completeCanonicalLocalStorageSetup(
        owner,
        createRecordRepository(owner),
        () => true,
      ),
    cookie: async () =>
      (await read('PRAGMA schema_version'))[0]?.schema_version,
    triggers: () =>
      read(
        "SELECT name, sql FROM sqlite_master WHERE type = 'trigger' ORDER BY name",
      ),
  };
}

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'orot-canonical-reopen-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

test('a relaunch of an installed database keeps the schema cookie and guards', async () => {
  const path = join(dir, 'synthetic.db');
  const first = await launch(path);
  await first.setup();
  first.close();

  const second = await launch(path);
  try {
    const before = await second.cookie();
    const definitions = await second.triggers();
    // Each opening reruns every installer. Unchanged guards must stay in
    // place so cookie-keyed setup caches do not all reinstall afterwards.
    await second.setup();
    expect(await second.cookie()).toBe(before);
    expect(await second.triggers()).toEqual(definitions);
  } finally {
    second.close();
  }
});

test('a Visit period trigger left by an earlier build is dropped once', async () => {
  const path = join(dir, 'synthetic.db');
  const first = await launch(path);
  await first.setup();
  const name = 'visit_question_period_deleted_health_observations';
  const read = async () =>
    (
      await first.owner.execute(
        "SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = ?",
        [name],
      )
    ).rows[0]?.sql;
  expect(await read()).toBeUndefined();
  try {
    // Simulate a period trigger left by an older app version.
    await first.owner.execute(
      `CREATE TRIGGER ${name} AFTER DELETE ON health_observations BEGIN DELETE FROM visit_question_periods WHERE 0; END`,
    );
    await first.owner.transaction(setupVisitQuestionPeriods);
    expect(await read()).toBeUndefined();
    // Later openings change nothing.
    const before = await first.cookie();
    await first.owner.transaction(setupVisitQuestionPeriods);
    expect(await first.cookie()).toBe(before);
  } finally {
    first.close();
  }
});
