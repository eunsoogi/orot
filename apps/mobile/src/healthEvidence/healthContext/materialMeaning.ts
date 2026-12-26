import type { projectHealthContext } from './projection';
import type { HealthContextReport, HealthContextTopic } from './types';

type Projection = ReturnType<typeof projectHealthContext>;

const recordedDays =
  'Days with a record, not samples. Only datesWithoutRecords have none, for this kind only; a summary without daily rows does not mean unrecorded days.';

export const quantityMeaning = {
  sampleCount: 'Number of observation samples, never an amount.',
  latest: 'Latest amount with its time, never a sample count or period total.',
  recordedDays,
  sensorSeries:
    'Separate sources; never add overlapping sources into a daily total.',
};

const medicationMeaning = {
  scheduleStatus:
    'registered and not_registered are known Health schedule states; not_available means this source supplies no schedule flag. No registered schedule does not negate recorded medication use or prove no prescription.',
  doseHistory:
    'effectiveAt is the source event time, not necessarily intake: only taken or administered events or observed status taken establish recorded intake. scheduledAt is a scheduled time, not intake. Missing events are unknown. Pages are ordered by event time then internal identity; data changes between pages can shift results.',
  useEvidence:
    'Acknowledge user_confirmed_current_use or recorded_doses_in_period as known evidence. The latter confirms observed doses only in this period, not future adherence. catalog_only and prescription_only describe this source, not the absence of use elsewhere. Missing dates remain unknown, not missed doses.',
  daysWithDoseRecords:
    'Number of local days with a dose record of any status, from firstDoseRecordDate to lastDoseRecordDate, for this medication only. It includes days on which a dose was only recorded as skipped, so it is not the number of days on which the medication was taken.',
};

const sleepMeaning = {
  observedAsleepSeconds:
    'Direct total duration of observed asleep intervals in this exact window, already merged across overlapping stages and exclusive of awake/in-bed intervals. No extrapolation.',
  meanRecordedDailyMinutes:
    'Mean of calendar-day unions of asleep intervals over recorded dates, not a complete-night total.',
  stageMinutes: 'Stage totals over the whole period, not daily means.',
  completeNightCoverage:
    'Calendar-day aggregation establishes neither presence nor absence of complete-night records.',
  recordedDays,
};

const symptomMeaning = {
  recordedDays:
    'Calendar days with an entry, for symptoms only. On otherDates no entry was made, which does not mean that there was no symptom.',
};

/** App-authored meanings accompany the material of every model. They explain
 * fields that the material holds, so an empty medication list has none. */
export function healthMaterialMeaning(
  topic: HealthContextTopic,
  held: Pick<HealthContextReport, 'doseHistory'> &
    Readonly<{ medications: readonly unknown[] }>,
) {
  switch (topic) {
    case 'measurements':
    case 'activity':
      return quantityMeaning;
    case 'medications':
      return held.medications.length || held.doseHistory
        ? medicationMeaning
        : undefined;
    case 'sleep':
      return sleepMeaning;
    case 'symptoms':
      return symptomMeaning;
  }
}

const unrecordedDays = 'unrecorded_days_are_unknown_not_zero_or_missed_doses';
const workoutPauses =
  'workout_intervals_can_include_pauses_partial_overlap_does_not_attribute_the_whole_heart_rate_sample';
const medicationsOnly =
  'medication_registration_and_current_confirmation_are_distinct_from_individual_dose_completion';

/** Keep only the notes that this material can need. One is about unrecorded
 * days, one about samples during a workout, and one about medications. */
export function healthMaterialLimitations(
  topic: HealthContextTopic,
  { quantities, sleep, symptoms, calendarDays, limitations }: Projection,
): readonly string[] {
  const complete =
    topic === 'sleep'
      ? !sleep.missingCalendarDays
      : topic === 'symptoms'
        ? symptoms.recordedDays === calendarDays
        : topic !== 'medications' &&
          quantities.length > 0 &&
          quantities.every(series => !series.missingCalendarDays);
  const overlapsWorkout = quantities.some(series =>
    series.activityContext?.some(group => group.context === 'workout_overlap'),
  );
  return limitations.filter(
    limitation =>
      !(complete && limitation === unrecordedDays) &&
      !(!overlapsWorkout && limitation === workoutPauses) &&
      !(topic !== 'medications' && limitation === medicationsOnly),
  );
}
