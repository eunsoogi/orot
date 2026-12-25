import { materialValues } from '../../aiFeatures/integration/materialValues';
import { readableHealthMaterial } from '../../aiFeatures/integration/readableHealthMaterial';
import { quantityMeaning } from '../../healthEvidence/healthContext/materialMeaning';

function compactStatisticSemantics(value: unknown) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).length !== 4
  )
    return value;
  const fields = value as Record<string, unknown>;
  return Object.entries(quantityMeaning).every(
    ([key, content]) => fields[key] === content,
  )
    ? 'Samples≠amount/days. Latest=last value/time, not count/total. Only datesWithoutRecords have no record, for this kind only; no daily rows≠unrecorded days. Never sum sensor overlap.'
    : value;
}

const measurementLimits: Record<string, string> = {
  unrecorded_days_are_unknown_not_zero_or_missed_doses:
    'Unrecorded days: unknown, not zero or missed doses.',
  heart_rate_workout_overlap_is_temporal_only_not_exercise_causation_or_abnormality:
    'Heart-rate/workout overlap: timing only; not exercise, cause or abnormality.',
  workout_intervals_can_include_pauses_partial_overlap_does_not_attribute_the_whole_heart_rate_sample:
    'Workouts may pause; partial overlap cannot attribute the whole pulse sample.',
  no_recorded_workout_overlap_is_not_resting_heart_rate_or_proof_of_inactivity_recovery_may_follow_workouts:
    'No recorded workout overlap is not resting pulse or evidence of inactivity; recovery may follow workouts.',
  unknown_activity_includes_missing_intervals_no_available_workouts_or_samples_extending_beyond_period_no_permission_inference:
    'Unknown activity includes missing intervals, unavailable workouts or samples beyond the period; infer no permission state.',
  medication_registration_and_current_confirmation_are_distinct_from_individual_dose_completion:
    'Medication registration and current confirmation differ from completion of each dose.',
};

/** Preserve exact facts while hoisting only identical system-owned artifact metadata. */
export function compactVisitEvidence(
  items: readonly (readonly (string | null)[])[],
  outputOnly: boolean,
  isCanonicalHealth: (index: number) => boolean,
): string {
  const originals = items.map(row => [...row]);
  const parsed = items.map((row, index) => {
    const value = row[4];
    if (
      !value ||
      (row[1] !== 'generated_artifact' &&
        !(isCanonicalHealth(index) && value.startsWith('health_context: ')))
    )
      return undefined;
    try {
      const result: unknown = JSON.parse(
        materialValues(value).replace(/^health_context: /, ''),
      );
      return result && typeof result === 'object' && !Array.isArray(result)
        ? (result as Record<string, unknown>)
        : undefined;
    } catch {
      return undefined;
    }
  });
  const artifacts = parsed.filter(
    (row, index) => row && items[index]?.[1] === 'generated_artifact',
  );
  const shared: Record<string, unknown> = {};
  const first = artifacts[0];
  if (first && artifacts.length > 1) {
    for (const key of [
      'kind',
      'provider',
      'model',
      'sourceStatus',
      'warning',
      'excerptTruncated',
      'sources',
      'retainedResearch',
    ]) {
      if (
        Object.hasOwn(first, key) &&
        artifacts.every(
          row =>
            row &&
            Object.hasOwn(row, key) &&
            JSON.stringify(row[key]) === JSON.stringify(first[key]),
        )
      )
        if (
          !outputOnly ||
          (key !== 'provider' &&
            key !== 'model' &&
            (!Array.isArray(first[key]) || first[key].length !== 0))
        )
          shared[key] = first[key];
    }
  }
  const rows = originals.map((row, index) => {
    const content = parsed[index];
    if (!content) return row;
    if (row[1] !== 'generated_artifact') {
      const limits = content.limitations;
      const health =
        outputOnly && content.topic === 'measurements' && Array.isArray(limits)
          ? {
              ...content,
              statisticSemantics: compactStatisticSemantics(
                content.statisticSemantics,
              ),
              limitations: limits.map(value =>
                typeof value === 'string' &&
                Object.hasOwn(measurementLimits, value)
                  ? measurementLimits[value]
                  : value,
              ),
            }
          : content;
      const { timeZone } = (content.period ?? {}) as { timeZone?: string };
      return [
        ...row.slice(0, 4),
        { health_context: readableHealthMaterial(health, timeZone) },
      ];
    }
    const distinct = Object.fromEntries(
      Object.entries(content).filter(
        ([key]) =>
          !Object.hasOwn(shared, key) &&
          !(
            outputOnly &&
            (key === 'provider' ||
              key === 'model' ||
              ((key === 'sources' || key === 'retainedResearch') &&
                Array.isArray(content[key]) &&
                content[key].length === 0))
          ),
      ),
    );
    return [...row.slice(0, 4), distinct];
  });
  if (
    outputOnly &&
    shared.warning ===
      'Historical AI-generated answer, not independently verified medical evidence.'
  )
    shared.warning = 'Historical AI; unverified.';
  const compact =
    (Object.keys(shared).length
      ? 'Shared structured artifact fields ' + JSON.stringify(shared) + '\n'
      : '') + JSON.stringify(rows);
  const full = JSON.stringify(items);
  return compact.length < full.length ? compact : full;
}
