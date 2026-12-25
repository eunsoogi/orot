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
import { readClosedToModelUse } from '../closedToModelUse';
import { guardedNativeDatabase } from '../protectedReadEpoch';
import {
  citedOverPeriod,
  deleteRecord,
  editRecord,
} from '../testSupport/closingReasonsThroughReports';
import { setup } from '../testSupport/conversationHistoryDisplayFixture';

// An update from a build without the marks of used records (#4624). The
// synthetic file is opened only through the app's own startup, as after an
// update: nothing here opens the storage of research or prepares its triggers.
const cited = Object.keys(citedOverPeriod) as (keyof typeof citedOverPeriod)[];
const isMark = "name GLOB '*period_record*'";
const read = async (db: SqlDatabase, query: string) =>
  (await db.execute(query)).rows;
const schema = (db: SqlDatabase) =>
  read(db, `SELECT name, sql FROM sqlite_master WHERE ${isMark} ORDER BY name`);
let dir: string;
let path: string;
let inside: Awaited<ReturnType<typeof setup>>['inside'];

/** One answer over a period, one over a summary and one over research. */
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'orot-period-marks-'));
  path = join(dir, 'synthetic.db');
  const f = await setup(path);
  ({ inside } = f);
  for (const id of cited) {
    const source = await citedOverPeriod[id](f);
    await f.save(id, { sources: [source], citations: [source.reference] });
  }
  for (const { name } of await read(
    f.db,
    `SELECT name FROM sqlite_master WHERE type = 'trigger' AND ${isMark}`,
  ))
    await f.db.execute(`DROP TRIGGER ${name}`);
  await f.db.execute('DROP TABLE saved_period_record_marks');
  expect(await schema(f.db)).toEqual([]);
  f.close();
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

async function launch(fail?: (query: string) => boolean) {
  const source = openSqliteTestDatabase(path);
  const native = source.database;
  const owner = guardedNativeDatabase({
    ...native,
    transaction: work =>
      native.transaction(tx =>
        work({
          ...tx,
          async execute(query, bindings) {
            if (fail?.(query)) throw new Error('database or disk is full');
            return tx.execute(query, bindings);
          },
        }),
      ),
  });
  await prepareBorrowedDatabase(owner);
  const repository = createRecordRepository(owner);
  return {
    db: owner,
    repository,
    inside,
    close: source.close,
    start: () =>
      completeCanonicalLocalStorageSetup(owner, repository, () => true),
    cookie: () => read(owner, 'PRAGMA schema_version'),
    closed: async () => [...(await readClosedToModelUse(owner, cited))].sort(),
  };
}

test.each([
  ['edited', editRecord],
  ['deleted', deleteRecord],
] as const)('a used record is %s right after the update', async (_, change) => {
  const f = await launch();
  try {
    await f.start();
    expect(await f.closed()).toEqual([]);
    await change(f as never);
    expect(await f.closed()).toEqual([...cited].sort());
  } finally {
    f.close();
  }
});

test('the first start prepares all triggers, and a second start changes no schema', async () => {
  const first = await launch();
  await first.start();
  const installed = await schema(first.db);
  const count = (kind: string) =>
    installed.filter(({ name }) => String(name).includes(kind)).length;
  expect(count('generated_research')).toBe(count('generated_summary'));
  expect(count('generated_research')).toBe(count('generated_conversation'));
  first.close();
  const second = await launch();
  try {
    const cookie = await second.cookie();
    await second.start();
    expect(await second.cookie()).toEqual(cookie);
    expect(await schema(second.db)).toEqual(installed);
  } finally {
    second.close();
  }
});

test('a start that fails at a research trigger leaves nothing, and the next one works', async () => {
  let failed = 0;
  const first = await launch(
    query =>
      query.startsWith('CREATE TRIGGER period_record_') &&
      query.includes('generated_research_dose_events') &&
      ++failed > 0,
  );
  await expect(first.start()).rejects.toThrow('full');
  expect(failed).toBe(1);
  expect(
    (await schema(first.db)).filter(({ name }) =>
      /generated_(research|conversation)/u.test(String(name)),
    ),
  ).toEqual([]);
  first.close();
  const next = await launch();
  try {
    await next.start();
    await editRecord(next as never);
    expect(await next.closed()).toEqual([...cited].sort());
  } finally {
    next.close();
  }
});
