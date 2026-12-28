import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { appointment } from '../../agent/visitQuestions/testSupport/persistenceFixtures';
import { captureConversationVisitCandidates } from '../../aiFeatures/integration/captureConversationVisitCandidates';
import { prepareConversationVisitTarget } from '../../aiFeatures/integration/conversationVisitTarget';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { registerHealthContextEvidence } from '../../aiFeatures/integration/healthContextEvidence';
import { readHealthContextReport } from '../../healthEvidence/healthContext/reader';
import { decodeConversationArtifact } from '../conversationArtifactCodec';
import {
  buildVisitQuestionCandidates,
  readPriorAiResultsInPagesOfEight,
  seedPriorAiResultsForVisit,
  VISIT_TURN_ID,
} from '../testSupport/visitBackgroundEvidenceFixture';
import { appendCapturedVisitTurn } from '../testSupport/visitBackgroundEvidenceRun';
import {
  makeMeasurementObservation,
  measurementPeriodWindow,
} from '../testSupport/measurementPeriodFixture';

beforeEach(() => {
  jest
    .spyOn(Date, 'now')
    .mockReturnValue(Date.parse('2026-10-07T04:00:00.000Z'));
});
afterEach(() => {
  jest.restoreAllMocks();
});

test.each(['edited', 'deleted'] as const)(
  'a v2 Visit Questions turn keeps the measurement kinds it cited when a record is %s',
  async change => {
    const dir = mkdtempSync(join(tmpdir(), 'orot-visit-kinds-'));
    const connection = openSqliteTestDatabase(join(dir, 'records.sqlite'));
    const db = connection.database;
    const signal = new AbortController().signal;
    try {
      await prepareBorrowedDatabase(db);
      const { storage, records, data } = await seedPriorAiResultsForVisit(
        db,
        2,
      );
      const mass = makeMeasurementObservation('mass-1', 'weight', 65, 'kg');
      const resting = makeMeasurementObservation(
        'healthkit:restingHeartRate:rhr-1',
        'resting_heart_rate',
        60,
        'count/min',
        'healthkit',
      );
      await records.put('health_observation', mass);
      await records.put('health_observation', resting);

      const registry = new LocalEvidenceReferenceRegistry();
      const { background, registerSource } =
        await readPriorAiResultsInPagesOfEight({
          database: db,
          storage,
          data,
          registry,
          expectedCount: 2,
        });
      const target = await prepareConversationVisitTarget({
        data,
        registry,
        appointmentId: appointment.id,
        signal,
      });
      const scope = {
        kind: 'health_context_period' as const,
        version: 1 as const,
        topic: 'measurements' as const,
        window: measurementPeriodWindow,
      };
      const read: Parameters<
        typeof registerHealthContextEvidence
      >[0]['read'] = (window, topics) =>
        readHealthContextReport(db, window, topics);
      const period = registerHealthContextEvidence({
        registry,
        read,
        scope,
        report: await read(scope.window, [scope.topic]),
      });
      const captured = await captureConversationVisitCandidates({
        target: target!,
        candidates: buildVisitQuestionCandidates([period], background, 1),
        validate: async () => true,
        register: registerSource,
        registry,
        signal,
      });
      await appendCapturedVisitTurn({ storage, captured });

      const saved = async () =>
        String(
          (
            await db.execute(
              'SELECT result_json FROM conversation_artifacts WHERE id = ?',
              [VISIT_TURN_ID],
            )
          ).rows[0]?.result_json,
        );
      const closed = async () =>
        (
          await db.execute(
            "SELECT closed FROM saved_period_record_marks WHERE report_kind = 'generated_conversation' AND report_id = ?",
            [VISIT_TURN_ID],
          )
        ).rows[0]?.closed;
      const raw = await saved();
      expect(JSON.parse(raw).visitQuestions.version).toBe(2);
      expect(
        decodeConversationArtifact(raw)?.sources.find(
          source => 'kind' in source && source.kind === 'health_context_period',
        ),
      ).toMatchObject({ measurementKinds: ['body_mass'] });
      expect(
        (
          await db.execute(
            'SELECT topic FROM conversation_artifact_periods WHERE artifact_id = ?',
            [VISIT_TURN_ID],
          )
        ).rows,
      ).toEqual([{ topic: 'measurement:body_mass' }]);

      const mutate = (record: typeof mass, amount: number) =>
        change === 'edited'
          ? records.put('health_observation', {
              ...record,
              value: { ...record.value, amount },
            })
          : records.delete('health_observation', record.id);
      await mutate(resting, 64);
      expect(await closed()).toBe(0);
      await mutate(mass, 68);
      expect(await closed()).toBe(1);
      // Only the model check changes; the shown turn and its digest stay.
      expect(await saved()).toBe(raw);
      expect(
        (
          await db.execute(
            'SELECT artifact_id FROM conversation_visit_result_digests WHERE artifact_id = ?',
            [VISIT_TURN_ID],
          )
        ).rows,
      ).toHaveLength(1);
    } finally {
      connection.close();
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
