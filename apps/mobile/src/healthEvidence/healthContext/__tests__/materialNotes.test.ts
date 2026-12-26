import { compactVisitEvidence } from '../../../agent/visitQuestions/compactVisitEvidenceProjection';
import { healthMaterialLimitations, quantityMeaning } from '../materialMeaning';
import { readCoverageMaterial } from '../testSupport/coverageMaterial';
import type { HeartRateActivityGroup } from '../types';

const pauses =
  'workout_intervals_can_include_pauses_partial_overlap_does_not_attribute_the_whole_heart_rate_sample';
const registration =
  'medication_registration_and_current_confirmation_are_distinct_from_individual_dose_completion';

const notes = (
  topic: Parameters<typeof healthMaterialLimitations>[0],
  context: HeartRateActivityGroup['context'],
) =>
  healthMaterialLimitations(topic, {
    limitations: ['always', pauses, registration],
    calendarDays: 2,
    quantities: [{ missingCalendarDays: 1, activityContext: [{ context }] }],
    sleep: { missingCalendarDays: 1 },
    symptoms: { recordedDays: 1 },
  } as unknown as Parameters<typeof healthMaterialLimitations>[1]);

test('a note goes only to material that it can explain', () => {
  expect(notes('measurements', 'workout_overlap')).toEqual(['always', pauses]);
  expect(notes('measurements', 'unknown')).toEqual(['always']);
  expect(notes('medications', 'unknown')).toEqual(['always', registration]);
});

test('the short visit form keeps the meaning and the coverage of measurements', async () => {
  const { batch, topics } = await readCoverageMaterial('short', {
    feature: 'visit',
  });
  const { content } = batch.items[1]!;
  const compact = compactVisitEvidence(
    [['e1', 'personal_record', null, 'unknown', content]],
    true,
    () => true,
  );
  expect(compact).toContain(
    'Only datesWithoutRecords have no record, for this kind only; no daily rows≠unrecorded days.',
  );
  expect(compact).not.toContain(quantityMeaning.recordedDays);
  expect(compact).toContain(
    `"recordCoverage":${JSON.stringify(topics.measurements.quantities[0]!.recordCoverage)}`,
  );
});
