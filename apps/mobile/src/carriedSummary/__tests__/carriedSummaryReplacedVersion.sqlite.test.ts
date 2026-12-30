import '../../../test-support/mocks/conversationExecution';
import { rowsOf } from '../../../test-support/rowsOf';
import { reportObservation } from '../../aiFeatures/integration/testSupport/dailyReportFailureStageFixtures';
import { commitHealthKitChanges } from '../../healthkit/commitHealthKitChanges';
import {
  later,
  routeNames,
  routes,
  settle,
  summaryAnswer,
  withCarriedSummary,
  type CarriedSummaryHarness,
} from '../testSupport/carriedSummaryHarness';

const text = 'Zaubernuss 요약입니다.';
const replacedOnly = {
  ...reportObservation,
  id: 'cited-by-replaced-version',
  effectiveAt: '2035-01-01T02:00:00Z',
};
const uncited = {
  ...reportObservation,
  id: 'cited-by-no-version',
  effectiveAt: '2034-12-01T02:00:00Z',
};
const edited = <T extends typeof reportObservation>(record: T) => ({
  ...record,
  value: { kind: 'quantity' as const, amount: 91, unit: 'count/min' },
});
type Step = (f: CarriedSummaryHarness) => Promise<unknown>;

const cited = async (f: CarriedSummaryHarness, runId: string) =>
  (
    await f.database.execute(
      "SELECT record_id AS id FROM symptom_summary_sources WHERE summary_id = ? AND record_kind = 'health_observation' ORDER BY record_id",
      [runId],
    )
  ).rows.map(row => row.id);

const editIt: Step = f =>
  f.records.put('health_observation', edited(replacedOnly));
const makeAgain: Step = f =>
  f.daily('daily-2', 'daily-1', { sourceIds: [reportObservation.id] });

/** Only the version that was replaced cites one record of the day. */
async function twoVersions(f: CarriedSummaryHarness) {
  await f.records.put('health_observation', replacedOnly);
  await f.records.put('health_observation', uncited);
  f.respond(() => summaryAnswer(text));
  await f.daily();
  await settle();
  // The request for the summary of the new version fails.
  f.respond(() => '형식이 틀린 답');
  await makeAgain(f);
  await settle();
  expect(await cited(f, 'daily-1')).toEqual([
    replacedOnly.id,
    reportObservation.id,
  ]);
  expect(await cited(f, 'daily-2')).toEqual([reportObservation.id]);
  expect(f.requests).toHaveLength(2);
  expect(await f.summary()).toEqual([text]);
  expect(f.inFile('Zaubernuss')).toBe(true);
}

/** Gone in the step of the change itself, before anything reads the summary. */
async function expectErased(f: CarriedSummaryHarness) {
  const { rows } = await f.database.execute(
    "SELECT count(*) AS n FROM carried_summary WHERE trim(body) <> ''",
  );
  expect(rows[0]!.n).toBe(0);
  expect(f.inFile('Zaubernuss')).toBe(false);
  expect(await f.summary()).toBeUndefined();
}

const changes: readonly [string, Step][] = [
  ['edited', editIt],
  ['deleted', f => f.records.delete('health_observation', replacedOnly.id)],
  [
    'edited by Apple Health sync',
    f =>
      commitHealthKitChanges(f.records, async writer => {
        await writer.get('health_observation', replacedOnly.id);
        await writer.put('health_observation', edited(replacedOnly));
        return 0;
      }),
  ],
  [
    'deleted by Apple Health sync',
    f =>
      commitHealthKitChanges(f.records, async writer =>
        Number(await writer.delete('health_observation', replacedOnly.id)),
      ),
  ],
];

describe.each(routeNames)('%s', route => {
  test.each(rowsOf(routeNames, route, changes))(
    'the summary goes when a record that only the replaced version cites is %s',
    (_name, change) =>
      withCarriedSummary(routes[route], async f => {
        await twoVersions(f);
        await change(f);
        await expectErased(f);
        // The failed request is not sent again.
        await settle();
        expect(f.requests).toHaveLength(2);
      }),
  );

  test('a record that no version cites changes nothing', () =>
    withCarriedSummary(routes[route], async f => {
      await twoVersions(f);
      await f.records.put('health_observation', edited(uncited));
      await f.records.delete('health_observation', uncited.id);
      // Nor does saving a cited record again as it was.
      await f.records.put('health_observation', replacedOnly);
      expect(await f.summary()).toEqual([text]);
      expect(f.inFile('Zaubernuss')).toBe(true);
    }));

  test.each(['cited-memory', 'other-memory'])(
    'deleting a memory removes the summary only when a replaced version cites it (%s)',
    deleted =>
      withCarriedSummary(routes[route], async f => {
        await twoVersions(f);
        for (const id of ['cited-memory', 'other-memory'])
          await f.database.execute(
            'INSERT INTO agent_memory_records (id, record_json) VALUES (?, ?)',
            [id, '{"text":"synthetic","meta":{}}'],
          );
        await f.database.execute(
          "INSERT INTO symptom_summary_sources (summary_id, record_kind, record_id) VALUES ('daily-1', 'reviewed_memory', 'cited-memory')",
        );
        await f.database.execute(
          'DELETE FROM agent_memory_records WHERE id = ?',
          [deleted],
        );
        if (deleted === 'cited-memory') await expectErased(f);
        else expect(await f.summary()).toEqual([text]);
      }),
  );

  test('the summary goes when a turn it read was built on the replaced version', () =>
    withCarriedSummary(routes[route], async f => {
      await f.records.put('health_observation', replacedOnly);
      f.respond(() => '형식이 틀린 답');
      await f.daily();
      await settle();
      await f.turn('built-on-day', later(5));
      // The edge that a saved answer keeps to a saved result it was built on.
      await f.database.execute(
        "INSERT INTO conversation_artifact_sources (artifact_id, record_kind, record_id) VALUES ('built-on-day', 'generated_summary', 'daily-1')",
      );
      f.respond(() => summaryAnswer(text));
      await f.pattern('pattern', later(10));
      await settle();
      await f.database.execute(
        "DELETE FROM carried_summary_sources WHERE kind = 'daily'",
      );
      f.respond(() => '형식이 틀린 답');
      await makeAgain(f);
      await settle();
      expect(await f.summary()).toEqual([text]);
      await editIt(f);
      await expectErased(f);
    }));

  test('a day made again and then edited while the request runs stores nothing old', () =>
    withCarriedSummary(routes[route], async f => {
      await f.records.put('health_observation', replacedOnly);
      f.respond(async () => {
        f.respond(() => '형식이 틀린 답');
        await makeAgain(f);
        await editIt(f);
        return summaryAnswer(text);
      });
      await f.daily();
      await settle();
      expect(f.requests).toHaveLength(2);
      await expectErased(f);
    }));
});
