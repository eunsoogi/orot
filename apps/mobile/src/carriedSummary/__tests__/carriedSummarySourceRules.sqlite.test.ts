import '../../../test-support/mocks/conversationExecution';
import { dailyReportModelStatements } from '../../aiFeatures/integration/dailyReportMealNutrition';
import { reportObservation } from '../../aiFeatures/integration/testSupport/dailyReportFailureStageFixtures';
import { readCarriedTurn } from '../../storage/carriedSummaryTurns';
import { invalidateDailyReportRun } from '../../storage/dailyReportInvalidation';
import { syntheticCall } from '../testSupport/syntheticCall';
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
const earlier = ['앞선 요약 문장입니다.'];
type Step = (f: CarriedSummaryHarness) => Promise<unknown>;
const sql =
  (statement: string): Step =>
  f =>
    f.database.execute(statement);
const deleteVisit: Step = f =>
  f.database.execute('DELETE FROM appointments WHERE id = ?', [
    f.result.appointmentId,
  ]);

/** The stored state itself, because a read would also remove a stale summary. */
async function expectErased(f: CarriedSummaryHarness) {
  const { rows } = await f.database.execute(
    "SELECT count(*) AS n FROM carried_summary WHERE trim(body) <> ''",
  );
  expect(rows[0]!.n).toBe(0);
  expect(f.inFile('Zaubernuss')).toBe(false);
}

/** A Disease Possibility answer stored with its submitted input, as the answer
 * to a question with a photo is. Conversation does not reuse such an answer. */
async function photoReport(f: CarriedSummaryHarness) {
  const source = await f.source();
  const question = '사진을 보고 가능성을 알려 주세요';
  await f.turn('photo-report', later(10), {
    question,
    answer: 'Fotogeheim 설명입니다.',
    entryIntent: 'possibilities',
    sources: [source],
    citations: [source.reference],
    submittedInput: {
      schemaVersion: 1,
      inputRevision: 1,
      sessionId: 'session',
      requestId: 'photo-report',
      question,
    },
  });
}

describe.each(routeNames)('%s', route => {
  // Decision 28 of #4482.
  test('a report that Conversation cannot read starts no request, and the turns since wait', () =>
    withCarriedSummary(routes[route], async f => {
      await f.earlierSummary();
      await f.turn('turn-new', later(2));
      await photoReport(f);
      await settle();
      expect(await readCarriedTurn(f.database, 'photo-report')).toBeUndefined();
      expect(f.requests).toHaveLength(0);
      expect(await f.summary()).toEqual(earlier);
      await f.daily();
      await settle();
      expect(f.requests).toHaveLength(1);
      expect(JSON.stringify(f.requests)).not.toContain('Fotogeheim');
      expect(f.input().previousSummary).toEqual(earlier);
      expect(f.input().reports).toHaveLength(1);
      expect(JSON.stringify(f.input().turns)).toContain('turn-new');
    }));

  // Decision 27 of #4482.
  test('a number that Visit Questions cites is edited in place: report and summary stay', () =>
    withCarriedSummary(routes[route], async f => {
      f.respond(() => summaryAnswer(text));
      await f.visitQuestions('visit-questions', later(10), true);
      await settle();
      const { rows } = await f.database.execute(
        "SELECT record_id AS id FROM conversation_artifact_sources WHERE artifact_id = 'visit-questions' AND record_kind = 'health_observation'",
      );
      expect(rows).toEqual([{ id: reportObservation.id }]);
      await f.records.put('health_observation', {
        ...reportObservation,
        value: { kind: 'quantity', amount: 91, unit: 'count/min' },
      });
      expect(
        await readCarriedTurn(f.database, 'visit-questions'),
      ).toBeDefined();
      expect(await f.summary()).toEqual([text]);
    }));
});

const turnAndDay: Step = async f => {
  await f.turn('turn-a', later(1));
  await f.daily();
};
const removals: readonly [string, Step, Step][] = [
  [
    'a turn is only marked deleted',
    turnAndDay,
    sql("INSERT INTO conversation_deleted_artifacts (id) VALUES ('turn-a')"),
  ],
  [
    'a turn is rewritten in place',
    turnAndDay,
    sql(
      "UPDATE conversation_artifacts SET result_json = json_set(result_json, '$.answer', 'changed') WHERE id = 'turn-a'",
    ),
  ],
  [
    'a turn is sent again',
    turnAndDay,
    sql(
      "UPDATE conversation_requests SET status = 'interrupted' WHERE id = 'turn-a'",
    ),
  ],
  [
    'the row of its conversation is deleted',
    turnAndDay,
    sql("DELETE FROM conversation_artifact_sessions WHERE id = 'session'"),
  ],
  [
    'its conversation is retired',
    turnAndDay,
    sql(
      "INSERT INTO conversation_artifact_removed_sessions (id) VALUES ('session')",
    ),
  ],
  [
    'all conversations are cleared',
    turnAndDay,
    sql(
      'UPDATE conversation_artifact_generation SET generation = generation + 1',
    ),
  ],
  [
    'its day closes without an edited record',
    f => f.daily(),
    f => f.database.transaction(tx => invalidateDailyReportRun(tx, 'daily-1')),
  ],
  ['its visit is deleted', f => f.visitQuestions(), deleteVisit],
];
test.each(removals)('the summary goes when %s', (_name, make, remove) =>
  withCarriedSummary(routes.remote, async f => {
    f.respond(() => summaryAnswer(text));
    await make(f);
    await settle();
    expect(await f.summary()).toEqual([text]);
    await remove(f);
    await expectErased(f);
  }),
);

const during: readonly [string, Step, Step][] = [
  [
    'the turn behind the summary before it',
    f => f.earlierSummary(),
    sql("DELETE FROM conversation_artifacts WHERE id = 'turn-old'"),
  ],
  [
    'a call it read',
    f => syntheticCall.save(f.database, later(1)),
    f => syntheticCall.remove(f.database),
  ],
];
test.each(during)(
  'nothing is stored when %s is deleted while the request runs',
  (_name, make, remove) =>
    withCarriedSummary(routes.remote, async f => {
      await make(f);
      f.respond(async () => {
        await remove(f);
        return summaryAnswer(text);
      });
      await f.daily();
      await settle();
      expect(f.requests).toHaveLength(1);
      await expectErased(f);
    }),
);

test('an answer that was cut by its length is not stored', () =>
  withCarriedSummary(routes.remote, async f => {
    await f.earlierSummary();
    f.finishWith('length_limit');
    await f.daily();
    await settle();
    expect(f.requests).toHaveLength(1);
    expect(await f.summary()).toEqual(earlier);
  }));

test('meal and nutrition statements of a day are left out', () => {
  const claim = (words: string, source: string, fields: object = {}) => ({
    text: words,
    focus: 'observation',
    sourceReferences: [{ source, recordId: words }],
    ...fields,
  });
  expect(
    dailyReportModelStatements({
      observations: [
        claim('meal history', 'meal', { section: 'history' }),
        claim('record', 'record', { section: 'today' }),
      ],
      supportedContext: [
        claim('nutrition', 'meal'),
        claim('context', 'record'),
      ],
      followUpQuestions: ['question'],
    } as never),
  ).toEqual(['record', 'context', 'question']);
});
