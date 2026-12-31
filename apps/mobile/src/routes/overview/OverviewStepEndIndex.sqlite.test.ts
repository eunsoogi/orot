import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { withReopenableDatabase } from '../../../test-support/withMigratedDatabase';
import { ensureHealthContextGeneration } from '../../healthEvidence/healthContext/generation';
import { ensureStepEndIndex } from '../../healthEvidence/healthContext/stepEndIndex';
import { projectOverviewMetricSnapshot } from './metricLoader';
import { projectOverviewDisplaySteps } from './overviewDisplaySteps';

const indexName = 'health_context_step_ends';
const now = new Date(2035, 0, 13, 12);
const time = (day: number, hour = 0) =>
  new Date(2035, 0, day, hour).toISOString();

const put = (
  database: SqlExecutor,
  id: string,
  [start, end]: readonly [string, string],
  concept = 'step_count',
) =>
  database.execute(
    'INSERT INTO health_observations(id,effective_at,recorded_at,ingested_at,payload_json) VALUES (?,?,?,?,?)',
    [
      id,
      start,
      end,
      end,
      JSON.stringify({
        id,
        effectiveAt: start,
        endedAt: end,
        recordedAt: end,
        ingestedAt: end,
        observationKind: 'measurement',
        concept,
        value: { kind: 'quantity', amount: 100, unit: 'count' },
        reviewState: { status: 'unreviewed' },
        provenance: {
          origin: 'imported',
          sourceRecordIds: [id],
          source: { system: 'healthkit', sourceIdentifier: 'synthetic-watch' },
        },
      }),
    ],
  );

async function steps(database: SqlDatabase) {
  const { deferredSteps } = await projectOverviewMetricSnapshot(
    database,
    now,
    ['steps'],
    undefined,
    'overview-display',
  );
  const statements: Parameters<SqlExecutor['execute']>[] = [];
  const value = await projectOverviewDisplaySteps(
    {
      execute: (...statement) => {
        statements.push(statement);
        return database.execute(...statement);
      },
    },
    deferredSteps!,
  );
  const [sql, binds] = statements.at(-1)!;
  const plan = (await database.execute(`EXPLAIN QUERY PLAN ${sql}`, binds)).rows
    .map(row => String(row.detail))
    .filter(detail => /r USING .*(heart_covering|step_ends)/u.test(detail));
  return { value, plan };
}
const installed = async (database: SqlExecutor) =>
  (
    await database.execute(
      'SELECT 1 FROM sqlite_master WHERE type = ? AND name = ?',
      ['index', indexName],
    )
  ).rows.length === 1;

const prepare = async (database: SqlDatabase) => {
  await ensureHealthContextGeneration(database);
  for (const day of [10, 11, 12])
    await put(database, `day-${day}`, [time(day, 7), time(day, 8)]);
};

test.each([
  ['nothing older', async () => {}, null],
  [
    'a packet that started forty days before the window',
    (database: SqlExecutor) =>
      put(database, 'long', [time(-60), time(11, 6)], 'Step_Count'),
    '2035-01-11',
  ],
  [
    'an older packet without an end',
    (database: SqlExecutor) =>
      database.execute(
        `INSERT INTO health_observations(id,effective_at,recorded_at,ingested_at,payload_json)
         SELECT 'open', ?, recorded_at, ingested_at, json_remove(payload_json, '$.endedAt') FROM health_observations LIMIT 1`,
        [time(-60)],
      ),
    null,
  ],
] as const)(
  'the steps are the same before and after the index exists: %s',
  (_name, add, lastPartial) =>
    withReopenableDatabase(async ({ database }) => {
      await prepare(database);
      await add(database);
      const before = await steps(database);
      expect(before.plan.join()).toContain('health_context_heart_covering');
      await ensureStepEndIndex(database, () => true);
      const after = await steps(database);
      expect(after.plan).toEqual([
        expect.stringMatching(
          /^SEARCH r USING INDEX health_context_step_ends \(<expr>>\?/u,
        ),
      ]);
      expect(after.value).toEqual(before.value);
      const value = after.value;
      if (!value || value === 'partial-empty') throw new Error('No steps');
      // The days that the long packet covers stay marked as not complete.
      expect(
        value.days.filter(day => day.value !== null && day.partial).at(-1)
          ?.date ?? null,
      ).toBe(lastPartial);
    }),
);

test('the index holds no more entries to read when the stored history grows', () =>
  withReopenableDatabase(async ({ database }) => {
    await prepare(database);
    await ensureStepEndIndex(database, () => true);
    const [end] = (
      await database.execute(
        "SELECT substr(sql, instr(sql, '(') + 1, instr(sql, '|| ''!'', ') - instr(sql, '(') + 5) AS expression FROM sqlite_master WHERE name = ?",
        [indexName],
      )
    ).rows;
    // The planned search opens exactly the entries after the window start.
    const read = async () =>
      (
        await database.execute(
          `SELECT count(*) AS n FROM health_observations INDEXED BY ${indexName}
           WHERE lower(json_extract(payload_json, '$.concept')) = 'step_count'
             AND ${String(end!.expression)} > printf('%012d', 100000000000 + strftime('%s', ?))`,
          [time(-1)],
        )
      ).rows[0]?.n;
    expect(await read()).toBe(3);
    for (let day = 30; day < 430; day++)
      await put(database, `old-${day}`, [time(-day, 7), time(-day, 8)]);
    await put(database, 'heart', [time(12, 7), time(12, 8)], 'heart_rate');
    expect(await read()).toBe(3);
  }));

test('an interrupted creation leaves the steps readable and is finished later', () =>
  withReopenableDatabase(async fixture => {
    await prepare(fixture.database);
    const { value } = await steps(fixture.database);
    const interrupted: SqlDatabase = {
      execute: (...statement) => fixture.database.execute(...statement),
      transaction: work =>
        fixture.database.transaction(async tx => {
          await work(tx);
          expect(await installed(tx)).toBe(true);
          throw new Error('The process ended.');
        }),
    };
    await expect(ensureStepEndIndex(interrupted, () => true)).rejects.toThrow(
      'The process ended.',
    );
    fixture.reopen();
    expect(await installed(fixture.database)).toBe(false);
    expect((await steps(fixture.database)).value).toEqual(value);

    // Orot left the foreground: nothing starts, and the next return does it.
    await ensureStepEndIndex(fixture.database, () => false);
    expect(await installed(fixture.database)).toBe(false);
    await ensureStepEndIndex(fixture.database, () => true);
    expect(await installed(fixture.database)).toBe(true);
    expect((await steps(fixture.database)).value).toEqual(value);
  }));
