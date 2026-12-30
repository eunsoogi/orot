import '../../../test-support/mocks/conversationExecution';
import { rowsOf } from '../../../test-support/rowsOf';
import { localQueryTimestampKey } from '@orot/storage';
import { reportObservation } from '../../aiFeatures/integration/testSupport/dailyReportFailureStageFixtures';
import { createResearchArtifactStorage } from '../../storage/researchArtifactStorage';
import { result } from '../../storage/testSupport/savedResearchOverOneRecord';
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
/** No Daily Summary cites it: it lies months before the day. */
const other = {
  ...reportObservation,
  id: 'record-of-no-day',
  effectiveAt: '2034-07-01T00:00:00Z',
  recordedAt: '2034-07-01T00:00:00Z',
  ingestedAt: '2034-07-01T00:00:00Z',
};
type Step = (f: CarriedSummaryHarness) => Promise<unknown>;
const run =
  (sql: string): Step =>
  f =>
    f.database.execute(sql);
const link = (kind: string, id: string) =>
  run(
    `INSERT INTO conversation_artifact_sources (artifact_id, record_kind, record_id) VALUES ('built', '${kind}', '${id}')`,
  );
const editOther: Step = f =>
  f.records.put('health_observation', {
    ...other,
    value: { kind: 'quantity', amount: 91, unit: 'count/min' },
  });
const deleteOther: Step = f => f.records.delete('health_observation', other.id);

const overPeriod: Step = f =>
  f.database.execute(
    `INSERT INTO conversation_artifact_periods (artifact_id, topic, from_key, to_key, data_available_through_key)
      VALUES ('built', 'measurements', ?, ?, ?)`,
    ['2034-06-01', '2034-08-01', '2099-01-01'].map(day =>
      localQueryTimestampKey(`${day}T00:00:00Z`),
    ),
  );
const overResearch: Step = async f => {
  const storage = createResearchArtifactStorage(f.database);
  await storage.append(
    [{ ...result([await f.source(other.id)]), originSession: 'session' }],
    await storage.currentGeneration(),
    undefined,
    { id: 'session', version: 0 },
  );
  await link('generated_research', 'research-1')(f);
};
const overAnswer =
  (sessionId: string): Step =>
  async f => {
    const source = await f.source(other.id);
    await f.turn('far', later(2), {
      sessionId,
      sources: [source],
      citations: [source.reference],
    });
    await link('generated_conversation', 'far')(f);
  };

/** What `built` rests on besides the day, and the change that closes it. */
const cases: readonly [string, Step, Step][] = [
  ['a record of its cited period is edited', overPeriod, editOther],
  ['a record of its cited period is deleted', overPeriod, deleteOther],
  [
    'its cited research is deleted',
    overResearch,
    run('DELETE FROM research_artifacts WHERE id = 1'),
  ],
  ['a record behind its cited research is edited', overResearch, editOther],
  [
    'a source of its request is removed',
    run(
      "INSERT INTO conversation_request_sources (request_id, source_id) VALUES ('built', 'photo')",
    ),
    run(
      "INSERT INTO conversation_request_removed_sources (id) VALUES ('photo')",
    ),
  ],
  [
    'a record that an earlier answer cites is edited',
    overAnswer('session'),
    editOther,
  ],
  [
    'an earlier answer is deleted',
    overAnswer('session'),
    run("DELETE FROM conversation_artifacts WHERE id = 'far'"),
  ],
  [
    'the conversation of an earlier answer is hidden',
    overAnswer('foreign'),
    f => f.storage.hideSession('foreign', 0),
  ],
];

const kept = async (f: CarriedSummaryHarness) =>
  (
    await f.database.execute(
      "SELECT count(*) AS n FROM carried_summary WHERE trim(body) <> ''",
    )
  ).rows[0]!.n;

/** A summary written from a turn that rests on `daily-1` and on one more
 * source. With `again` the day is then made again and its request fails. */
async function summaryOfBuilt(
  f: CarriedSummaryHarness,
  rest: Step,
  again: boolean,
) {
  await f.records.put('health_observation', other);
  await f.storage.createSession('foreign', await f.storage.currentGeneration());
  f.respond(() => '형식이 틀린 답');
  await f.daily();
  await settle();
  await f.turn('built', later(5));
  await link('generated_summary', 'daily-1')(f);
  await rest(f);
  f.respond(() => summaryAnswer(text));
  await f.pattern();
  await settle();
  // As when what the turn was built on did not fit into the request.
  await f.database.execute(
    "DELETE FROM carried_summary_sources WHERE id IN ('far', 'daily-1')",
  );
  f.respond(() => '형식이 틀린 답');
  if (again) await f.daily('daily-2', 'daily-1');
  await settle();
  expect(await kept(f)).toBe(1);
  expect(await f.summary()).toEqual([text]);
  expect(f.inFile('Zaubernuss')).toBe(true);
}

describe.each(routeNames)('%s', route => {
  describe.each([
    ['', false],
    [' after its Daily Summary was made again', true],
  ] as const)('a turn%s', (_when, again) => {
    test.each(rowsOf(routeNames, route, cases))(
      'the summary goes when %s',
      (_name, rest, close) =>
        withCarriedSummary(routes[route], async f => {
          await summaryOfBuilt(f, rest, again);
          await close(f);
          // In the step of the change, before anything reads the summary.
          expect(await kept(f)).toBe(0);
          expect(f.inFile('Zaubernuss')).toBe(false);
          await f.visitQuestions('next', later(20));
          await settle();
          expect(f.requests.at(-1)).toBeDefined();
          expect(JSON.stringify(f.requests.at(-1))).not.toContain('Zaubernuss');
        }),
    );
  });

  test('the check of the stored summary finds it without the triggers', () =>
    withCarriedSummary(routes[route], async f => {
      await summaryOfBuilt(f, overPeriod, true);
      const { rows } = await f.database.execute(
        "SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'carried_%'",
      );
      for (const { name } of rows)
        await f.database.execute(`DROP TRIGGER ${String(name)}`);
      await editOther(f);
      expect(await kept(f)).toBe(1);
      expect(await f.summary()).toBeUndefined();
      expect(f.inFile('Zaubernuss')).toBe(false);
    }));

  test('a record that nothing behind the turn uses changes nothing', () =>
    withCarriedSummary(routes[route], async f => {
      await summaryOfBuilt(f, async () => {}, true);
      await editOther(f);
      await deleteOther(f);
      expect(await f.summary()).toEqual([text]);
    }));
});
