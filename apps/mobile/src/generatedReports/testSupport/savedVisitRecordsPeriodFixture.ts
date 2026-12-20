import { VisitQuestionCreateSchema } from '@orot/domain';
import { healthObservation } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { appointment } from '../../agent/visitQuestions/testSupport/persistenceFixtures';
import { readHealthContextReport } from '../../healthEvidence/healthContext/reader';
import { healthContextRevision } from '../../healthEvidence/healthContext/scope';
import { markCurrentVisitPeriod } from '../../storage/legacyVisitPeriodQuarantine';
import type { RecordRepository, SqlDatabase } from '@orot/storage';

export async function seedSavedVisitRecordsPeriod(
  database: SqlDatabase,
  records: RecordRepository,
  mode:
    | 'settled'
    | 'unsettled edited legacy'
    | 'unsettled unchanged legacy'
    | 'quarantined',
) {
  await records.put('appointment', appointment);
  const scope = {
    kind: 'health_context_period',
    version: 1,
    topic: 'measurements',
    window: {
      fromInclusive: '2035-03-10T00:00:00Z',
      toExclusive: '2035-03-11T00:00:00Z',
      timeZone: 'UTC',
    },
  } as const;
  const observation = {
    ...healthObservation(
      'exact-period-bp',
      'blood pressure systolic',
      '2035-03-10T02:00:00Z',
    ),
    ingestedAt: '2035-03-10T02:00:00Z',
    value: { kind: 'quantity' as const, amount: 111, unit: 'mmHg' },
  };
  await records.put('health_observation', observation);
  const original = await readHealthContextReport(database, scope.window, [
    scope.topic,
  ]);
  const question = VisitQuestionCreateSchema.parse({
    id: 'exact-period-question',
    appointmentId: appointment.id,
    effectiveAt: appointment.effectiveAt,
    position: 1,
    recordedAt: '2035-03-11T12:00:00Z',
    ingestedAt: '2035-03-11T12:00:00Z',
    provenance: { origin: 'derived', sourceRecordIds: [appointment.id] },
    reviewState: { status: 'unreviewed' },
    questionText: '합성 혈압 기록을 진료에서 확인할까요?',
    rationale: '합성 건강 기간을 다시 열어요.',
    priority: 'routine',
    evidenceSpanIds: [],
    healthContextSources: [
      {
        scope,
        revision: healthContextRevision(scope, original),
        deletionGeneration: original.deletionGeneration,
      },
    ],
  });
  await records.transaction(async (writer, tx) => {
    await writer.put('visit_question', question);
    if (!tx) throw new Error('Missing exact write transaction');
    // Set up the policy table through its actual writer on an unrelated row when needed.
    if (!mode.startsWith('unsettled'))
      await markCurrentVisitPeriod(tx, question);
    else
      await markCurrentVisitPeriod(tx, {
        ...question,
        id: 'different-question',
      });
    if (mode === 'quarantined')
      await tx.execute(
        "UPDATE visit_period_policy SET status='quarantined' WHERE question_id=?",
        [question.id],
      );
  });
  if (mode !== 'unsettled unchanged legacy')
    await records.put('health_observation', {
      ...observation,
      value: { ...observation.value, amount: 133 },
    });

  return { question, scope };
}
