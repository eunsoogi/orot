import '../../../test-support/mocks/conversationExecution';
import { pairRows } from '../../../test-support/pairRows';
import type { SqlDatabase } from '@orot/storage';
import { withReopenableDatabase } from '../../../test-support/withMigratedDatabase';
import {
  canRemoveCatalogRow,
  exactRow,
  prepareOtherCatalogRemoval,
} from '../../generatedReports/otherCatalogExclusions';
import { createGeneratedReportReader } from '../../generatedReports/readers';
import type { GeneratedReportRow } from '../../generatedReports/types';
import { createDailyReportStorage } from '../dailyReportStorage';
import { text } from '../testSupport/olderClosedReports';
import { replacedDay, second, shown } from '../testSupport/replacedDailyReport';
import {
  allowed,
  find,
  remove,
  tablesNaming,
} from '../testSupport/savedDailyReportDays';
import { withSavedReports } from '../testSupport/savedReportsOverOneRecord';
import {
  leaveUnverified,
  rewriteRun,
} from '../testSupport/unavailableSummaries';

const mark = (database: SqlDatabase, id: string) =>
  database.execute('INSERT INTO conversation_invalid_summaries VALUES (?)', [
    id,
  ]);

const causes: [string, (database: SqlDatabase, id: string) => unknown][] = [
  ['closed without a display receipt', mark],
  [
    'rewritten after saving',
    (database, id) => rewriteRun(database, id, '$.modelName', 'Rewritten'),
  ],
  ['unverified with another save time', leaveUnverified],
];
const texts = [
  ['health-summary', text],
  ['standalone-possibility', 'Saved possibility text'],
] as const;
const cases = pairRows(texts, causes).map(
  ([[id, body], [name, close]]) => [id, name, body, close] as const,
);

/** What the detail screen of this row in Records gets. */
const read = (database: SqlDatabase, row: GeneratedReportRow) =>
  createGeneratedReportReader(
    database,
    { data: jest.fn(), records: jest.fn() },
    () => true,
  ).read(row, new AbortController().signal, undefined, undefined, true);

/** Every saved result except `id`, with its text. */
const others = async (database: SqlDatabase, id: string) => [
  (
    await database.execute(
      'SELECT * FROM symptom_summary_runs WHERE id <> ? ORDER BY id',
      [id],
    )
  ).rows,
  (await database.execute('SELECT * FROM conversation_artifacts ORDER BY id'))
    .rows,
];

test.each(cases)(
  '%s that is %s stays unavailable until the person deletes it in Records',
  (id, _name, body, close) =>
    withSavedReports(
      f => Promise.resolve(close(f.db, id)),
      async opened => {
        const { database } = opened;
        // Neither the opening nor the listing deletes it or makes it available.
        expect(await opened.records(id)).toBe('listed as unavailable');
        expect(await tablesNaming(database, [body])).toEqual([
          'symptom_summary_runs',
        ]);
        const before = await others(database, id);
        const row = await find(database, id);
        expect(await read(database, row)).toBeNull();
        expect(canRemoveCatalogRow(row)).toBe(true);
        expect(await remove(database, row)).toBe(true);
        expect(await opened.records(id)).toBe('not listed');
        expect(await tablesNaming(database, [body])).toEqual([]);
        expect(await others(database, id)).toEqual(before);
      },
    ),
);

test('a deleted unavailable result does not come back after reopening', () =>
  withSavedReports(
    async f => {
      await mark(f.db, 'health-summary');
      expect(await remove(f.db, await find(f.db, 'health-summary'))).toBe(true);
    },
    async opened => {
      expect(await opened.records('health-summary')).toBe('not listed');
    },
  ));

const open = async (database: SqlDatabase, id: string) => {
  await database.execute(
    'DELETE FROM conversation_invalid_summaries WHERE id = ?',
    [id],
  );
};

test.each([
  ['starts', open, mark],
  ['stops', mark, open],
])(
  'a result that %s being unavailable during the confirmation is not deleted',
  (_name, before, during) =>
    withSavedReports(
      f => Promise.resolve(before(f.db, 'health-summary')),
      async ({ database }) => {
        const row = await find(database, 'health-summary');
        const run = await prepareOtherCatalogRemoval(database, row, allowed);
        expect(run).toBeDefined();
        await during(database, 'health-summary');
        expect(await run!()).toBe(false);
        expect(await find(database, 'health-summary')).toMatchObject({
          unavailable: !row.unavailable,
        });
      },
    ),
);

test('At a Glance returns an unavailable current Daily Summary without body and offers no deletion there', () =>
  withReopenableDatabase(async f => {
    const { identity } = await replacedDay(f.database);
    await leaveUnverified(f.database, second);
    f.reopen();
    expect(await shown(f.database, second)).toBe('listed as unavailable');
    const overview = await createDailyReportStorage(f.database).lookup(
      identity,
      undefined,
      'overview-presentation',
    );
    expect(overview).toMatchObject({
      status: 'stale',
      runId: second,
      revision: 2,
      sourceStatus: 'stale',
    });
    expect(overview).not.toHaveProperty('report');
    expect(overview).not.toHaveProperty('context');
    expect(overview).not.toHaveProperty('lineage');
    expect(JSON.stringify(overview)).not.toContain('Newer text');
    // Its detail asks for a readable row, so the check before the offer fails.
    const row = await find(f.database, second);
    expect(canRemoveCatalogRow(row)).toBe(true);
    expect(await exactRow(f.database, row, true)).toBe(true);
    expect(
      await exactRow(f.database, { ...row, unavailable: false }, true),
    ).toBe(false);
  }));
