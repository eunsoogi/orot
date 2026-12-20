import { VisitQuestionCreateSchema } from '@orot/domain';
import {
  insertMeal,
  updateMeal,
  type RecordRepository,
  type SqlDatabase,
} from '@orot/storage';
import {
  food,
  hash,
  mealWith,
  photo,
} from '../../../../../packages/storage/__tests__/mealStorageSupport';
import {
  appointment,
  evidenceSpan,
  sourceRecord,
} from '../../agent/visitQuestions/testSupport/persistenceFixtures';

/** Build and edit only disposable authored facts; the test reopens the real
 * file separately, with no stored question regeneration or provider. */
export async function seedEditedVisitRecordsSource(
  database: SqlDatabase,
  records: RecordRepository,
  kind: 'span' | 'meal',
) {
  await records.put('appointment', appointment);
  await records.put('source_record', sourceRecord as never);
  await records.put('evidence_span', evidenceSpan as never);
  const pictures = [photo('visit-source-meal', 0, hash('c'))];
  const meal = {
    ...mealWith('visit-source-meal', pictures),
    menuItems: [food({ name: '원래 합성 식사' })],
  };
  const storedMeal = {
    kind: 'meal_record',
    id: meal.id,
    occurredAt: meal.occurredAt,
    revision: 'original-meal-revision',
    label: '합성 식사',
  };
  if (kind === 'meal') {
    await insertMeal(database, meal, pictures);
    // A different meal with the old citation date must never be substituted.
    const decoyPhotos = [photo('synthetic-original-slot-decoy', 0, hash('d'))];
    const decoy = {
      ...mealWith('synthetic-original-slot-decoy', decoyPhotos),
      occurredAt: meal.occurredAt,
    };
    await insertMeal(
      database,
      { ...decoy, menuItems: [food({ name: '다른 합성 식사' })] },
      decoyPhotos,
    );
  }
  const question = VisitQuestionCreateSchema.parse({
    id: 'synthetic-saved-visit',
    effectiveAt: appointment.effectiveAt,
    recordedAt: '2026-10-10T00:00:00Z',
    ingestedAt: '2026-10-10T00:00:00Z',
    provenance: { origin: 'derived', sourceRecordIds: [sourceRecord.id] },
    reviewState: { status: 'unreviewed' },
    questionText: '합성 검사에 대해 물어볼까요?',
    rationale: '이 기록을 진료에 가져갈 수 있어요.',
    priority: 'routine',
    evidenceSpanIds: kind === 'span' ? [evidenceSpan.id] : [],
    ...(kind === 'meal' && { conversationSources: [storedMeal] }),
    appointmentId: appointment.id,
    position: 1,
  });
  await records.put('visit_question', question);
  const updatedText =
    kind === 'span' ? '수정한 합성 검사 메모' : '수정한 합성 식사';
  if (kind === 'span')
    await records.put('evidence_span', {
      ...evidenceSpan,
      text: updatedText,
    } as never);
  else
    await updateMeal(database, {
      ...meal,
      occurredAt: '2035-03-10T11:00:00.000Z',
      menuItems: [food({ name: updatedText })],
    });
  return { question, storedMeal, updatedText, meal };
}
