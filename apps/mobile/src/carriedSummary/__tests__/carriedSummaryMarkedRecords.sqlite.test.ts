import '../../../test-support/mocks/conversationExecution';
import { formatDateTime } from '../../i18n';
import type { RecordKind } from '@orot/storage';
import {
  deletionMarkTables,
  markDeleted,
  type DeletionMarkTable,
} from '../../aiFeatures/integration/testSupport/deletionMarks';
import { reportObservation } from '../../aiFeatures/integration/testSupport/dailyReportFailureStageFixtures';
import { readCarriedTurn } from '../../storage/carriedSummaryTurns';
import {
  later,
  routes,
  settle,
  summaryAnswer,
  withCarriedSummary,
  type CarriedSummaryHarness,
} from '../testSupport/carriedSummaryHarness';

const text = 'Zaubernuss 요약입니다.';
type Marked = (f: CarriedSummaryHarness) => readonly [string, RecordKind];
type Make = (f: CarriedSummaryHarness) => Promise<unknown>;
const visit: Marked = f => [f.result.appointmentId, 'appointment'];
const record: Marked = () => [reportObservation.id, 'health_observation'];
const recording: Marked = f => [f.result.recordingSourceId, 'source_record'];

/** An answer that cites no record itself, only the report before it. */
const overPattern: Make = async f => {
  await f.pattern('far', later(2));
  await f.turn('near', later(3));
  await f.database.execute(
    "INSERT INTO conversation_artifact_sources (artifact_id, record_kind, record_id) VALUES ('near', 'generated_conversation', 'far')",
  );
};

const mark = (
  f: CarriedSummaryHarness,
  table: DeletionMarkTable,
  marked: Marked,
  kind?: RecordKind,
) => {
  const [id, own] = marked(f);
  return markDeleted(f.database, table, id, kind ?? own);
};
const rowsKept = async (f: CarriedSummaryHarness, marked: Marked) => {
  const [id, kind] = marked(f);
  return f.records.get(kind, id);
};

const summaries: readonly [string, Make, Marked][] = [
  ['the visit of a report', f => f.visitQuestions(), visit],
  ['a record that a turn cites', f => f.pattern(), record],
  ['a record behind an earlier answer', overPattern, record],
  ['a record that a day cites', f => f.daily(), record],
  ['the recording of a recap', f => f.recap(), recording],
  ['the visit of a recap', f => f.recap(), visit],
];
describe.each(deletionMarkTables)('%s', table => {
  test.each(summaries)(
    'the summary goes once %s is marked as deleted, while the row is still there',
    (_name, make, marked) =>
      withCarriedSummary(routes.remote, async f => {
        f.respond(() => summaryAnswer(text));
        await make(f);
        await settle();
        expect(await f.summary()).toEqual([text]);
        // A record of another kind can have the same ID.
        await mark(f, table, marked, 'symptom_entry');
        await markDeleted(f.database, table, 'unrelated-record');
        expect(await f.summary()).toEqual([text]);
        await mark(f, table, marked);
        expect(await rowsKept(f, marked)).toBeTruthy();
        expect(await f.summary()).toBeUndefined();
        expect(f.inFile('Zaubernuss')).toBe(false);
      }),
  );

  test('nothing that rests on a marked record is sent for the next summary', () =>
    withCarriedSummary(routes.remote, async f => {
      f.leaveApp();
      await overPattern(f);
      await f.turn('plain', later(4));
      expect(await readCarriedTurn(f.database, 'near')).toBeDefined();
      await mark(f, table, record);
      for (const id of ['far', 'near'])
        expect(await readCarriedTurn(f.database, id)).toBeUndefined();
      expect(await readCarriedTurn(f.database, 'plain')).toBeDefined();
      f.enterApp();
      f.respond(() => summaryAnswer(text));
      await f.recap();
      await settle();
      expect(f.requests).toHaveLength(1);
      expect(f.input().turns).toEqual([
        {
          q: [formatDateTime(new Date(later(4))), '질문 plain'],
          answer: '대답 plain',
        },
      ]);
      expect(await f.summary()).toEqual([text]);
    }));

  test('nothing is stored when a record is marked while the request runs', () =>
    withCarriedSummary(routes.remote, async f => {
      f.respond(async () => {
        await mark(f, table, record);
        return summaryAnswer(text);
      });
      await f.pattern();
      await settle();
      expect(f.requests).toHaveLength(1);
      expect(await f.summary()).toBeUndefined();
    }));
});
