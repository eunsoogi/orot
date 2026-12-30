import '../../../test-support/mocks/conversationExecution';
import { rowsOf } from '../../../test-support/rowsOf';
import { sweepLocalData } from '../../../../../packages/storage/src/localDataSweep';
import { reportObservation } from '../../aiFeatures/integration/testSupport/dailyReportFailureStageFixtures';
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
import {
  dailyVersionsDeletedWith,
  deleteDailyVersions,
} from '../../storage/dailyReportDayDeletion';

const text = 'Zaubernuss 요약입니다.';
type Step = (f: CarriedSummaryHarness) => Promise<unknown>;

const editRecord: Step = f =>
  f.records.put('health_observation', {
    ...reportObservation,
    value: { kind: 'quantity', amount: 91, unit: 'count/min' },
  });
const deleteDay = async (f: CarriedSummaryHarness, runId: string) => {
  await f.database.transaction(async tx =>
    deleteDailyVersions(tx, await dailyVersionsDeletedWith(tx, runId)),
  );
};
const deleteTurn = (id: string) => (f: CarriedSummaryHarness) =>
  f.database.execute('DELETE FROM conversation_artifacts WHERE id = ?', [id]);

const cases: readonly [string, Step, Step][] = [
  [
    'its Daily Summary day is deleted',
    f => f.daily(),
    f => deleteDay(f, 'daily-1'),
  ],
  [
    'a day with an older version is deleted',
    async f => {
      await f.daily();
      await settle();
      await f.daily('daily-2', 'daily-1');
    },
    f => deleteDay(f, 'daily-2'),
  ],
  [
    'a report saved as a turn is deleted',
    f => f.possibility(),
    deleteTurn('possibility'),
  ],
  [
    'a conversation turn is deleted',
    async f => {
      await f.turn('turn-a', later(1));
      await f.daily();
    },
    deleteTurn('turn-a'),
  ],
  [
    'its conversation is removed',
    async f => {
      await f.turn('turn-a', later(1));
      await f.daily();
    },
    f => f.storage.hideSession('session', 0),
  ],
  [
    'a voice call is removed',
    async f => {
      await syntheticCall.save(f.database, later(1));
      await f.daily();
    },
    f => syntheticCall.remove(f.database),
  ],
  [
    'a record that its Daily Summary cites is edited',
    f => f.daily(),
    editRecord,
  ],
  [
    'a record that a report turn cites is edited',
    f => f.possibility(),
    editRecord,
  ],
  [
    'a cited record is deleted',
    f => f.pattern(),
    f => f.records.delete('health_observation', reportObservation.id),
  ],
  [
    'a question of its recap is edited',
    f => f.recap(),
    f =>
      f.database.execute(
        "UPDATE visit_questions SET payload_json = json_set(payload_json, '$.questionText', 'changed')",
      ),
  ],
  [
    'the time of its visit changes',
    f => f.visitQuestions(),
    async f => {
      const id = f.result.appointmentId;
      const visit = (await f.records.get('appointment', id))!;
      await f.records.put('appointment', {
        ...visit,
        effectiveAt: '2026-11-07T00:00:00Z',
      });
    },
  ],
  [
    'all data is deleted',
    f => f.daily(),
    // One transaction, as in the app. Alone, every statement waits for the disk.
    f => f.database.transaction(sweepLocalData),
  ],
];

describe.each(routeNames)('%s', route => {
  test.each(rowsOf(routeNames, route, cases))(
    'the summary goes when %s',
    (_name, make, remove) =>
      withCarriedSummary(routes[route], async f => {
        f.respond(() => summaryAnswer(text));
        await make(f);
        await settle();
        expect(await f.summary()).toEqual([text]);
        expect(f.inFile('Zaubernuss')).toBe(true);
        await remove(f);
        const { rows } = await f.database.execute(
          "SELECT count(*) AS n FROM carried_summary WHERE trim(body) <> ''",
        );
        expect(rows[0]!.n).toBe(0);
        expect(await f.summary()).toBeUndefined();
        // The app vacuums the file after deleting all data (finishLocalDataClear).
        if (_name === 'all data is deleted') await f.database.execute('VACUUM');
        expect(f.inFile('Zaubernuss')).toBe(false);
      }),
  );

  test('making a report again writes the summary again and does not remove it', () =>
    withCarriedSummary(routes[route], async f => {
      f.respond(() => summaryAnswer(text));
      await f.daily();
      await settle();
      let during: unknown;
      f.respond(async () => {
        during = await f.summary();
        return '형식이 틀린 답';
      });
      await f.daily('daily-2', 'daily-1');
      expect(await f.summary()).toEqual([text]);
      await settle();
      expect(during).toEqual([text]);
      expect(await f.summary()).toEqual([text]);
      f.respond(() => summaryAnswer('다시 쓴 요약입니다.'));
      await f.daily('daily-3', 'daily-2');
      await settle();
      expect(f.input().previousSummary).toEqual([text]);
      expect(await f.summary()).toEqual(['다시 쓴 요약입니다.']);
      expect(f.inFile('Zaubernuss')).toBe(false);
    }));

  test('a day that closes after it was made again also removes a summary of its older version', () =>
    withCarriedSummary(routes[route], async f => {
      f.respond(() => summaryAnswer(text));
      await f.daily();
      await settle();
      f.respond(() => '형식이 틀린 답');
      await f.daily('daily-2', 'daily-1');
      await settle();
      expect(await f.summary()).toEqual([text]);
      await editRecord(f);
      expect(await f.summary()).toBeUndefined();
      expect(f.inFile('Zaubernuss')).toBe(false);
    }));

  test('something deleted while the request runs stores nothing', () =>
    withCarriedSummary(routes[route], async f => {
      await f.turn('turn-a', later(1));
      f.respond(async () => {
        await deleteTurn('turn-a')(f);
        return summaryAnswer(text);
      });
      await f.daily();
      await settle();
      expect(f.requests).toHaveLength(1);
      expect(await f.summary()).toBeUndefined();
      expect(f.inFile('Zaubernuss')).toBe(false);
    }));

  test('a closed report or turn is not in the input', () =>
    withCarriedSummary(routes[route], async f => {
      await f.possibility('closed-possibility', later(1));
      await settle();
      await editRecord(f);
      await f.turn('deleted-turn', later(2));
      await deleteTurn('deleted-turn')(f);
      await f.daily();
      await settle();
      const input = JSON.stringify(f.input());
      expect(input).not.toContain('closed-possibility');
      expect(input).not.toContain('deleted-turn');
      expect(input).not.toContain('previousSummary');
    }));
});
