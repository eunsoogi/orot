import {
  datedSleepExtrema,
  quantityNumericFacts,
  sleepNumericFacts,
  maximumDetailRows,
  omitsHealthDetailRows,
  type HealthNumericRequests,
} from './numericProjection';
import { healthSleepAwakeConflict } from './observationSemantics';
import type { HealthContextReport, HealthQuantityDay } from './types';
import { average, quantityStatistics, round } from './quantityStatistics';
import { projectHealthMedication } from './medicationProjection';
import {
  datePeriod,
  meanCoverage,
  recordCoverage,
  symptomCoverage,
} from './recordCoverage';

export type HealthContextDetail = 'summary' | 'weekly' | 'daily';

/** The local days with an entry, or nothing when they do not match the count. */
function symptomDays(report: HealthContextReport, dates: readonly string[]) {
  const entered = new Set<string>();
  // Entries come latest first, so one pass from the last day finds each day.
  let index = report.days.length - 1;
  for (const { effectiveAt } of report.symptoms.latest) {
    const at = Date.parse(effectiveAt);
    while (index > 0 && Date.parse(report.days[index]!.fromInclusive) > at)
      index--;
    if (report.days[index]) entered.add(report.days[index]!.date);
  }
  return entered.size === report.symptoms.recordedDays
    ? { recordCoverage: symptomCoverage(dates, entered) }
    : {};
}

/** Remove storage identities and name each calculation explicitly, without inventing clinical conclusions. */
export function projectHealthContext(
  report: HealthContextReport,
  detail: HealthContextDetail = 'summary',
  numeric?: HealthNumericRequests,
) {
  const dates = report.days.map(day => day.date);
  const completeDates = report.days
    .filter(day => !day.partial)
    .map(day => day.date);
  const recentDates = completeDates.slice(-7);
  const previousDates = completeDates.slice(-14, -7);
  // Only the two comparison windows need membership checks. Build their date
  // sets once, without scanning the full calendar for every reported sample day.
  const recentDateSet = new Set(recentDates);
  const previousDateSet = new Set(previousDates);
  const omitRows = omitsHealthDetailRows(report, detail);
  const weeks =
    detail === 'weekly' && !omitRows
      ? Array.from({ length: Math.ceil(dates.length / 7) }, (_, index) =>
          dates.slice(index * 7, index * 7 + 7),
        )
      : [];
  const asleepDays = report.sleep.filter(day => day.asleepSeconds > 0);
  // Clipped calendar days do not overlap. Add the existing union, never the
  // per-stage totals; a documented awake conflict precludes a combined claim.
  const observedAsleepSeconds = asleepDays.reduce(
    (seconds, day) => seconds + day.asleepSeconds,
    0,
  );
  const publishAsleepTotal =
    observedAsleepSeconds > 0 &&
    !report.limitations.includes(healthSleepAwakeConflict);
  return {
    period: report.window,
    calendarDays: dates.length,
    ...(omitRows
      ? {
          detailRowsOmitted: {
            requested: detail,
            maximumRows: maximumDetailRows,
            next: 'Request a narrower period for detail rows.',
          },
        }
      : {}),
    partialDates: report.days.filter(day => day.partial).map(day => day.date),
    quantities: report.quantities.map((series, index) => {
      const step =
        series.concept === 'step_count' ||
        series.concept === 'workout_duration';
      const recent = series.days.filter(day => recentDateSet.has(day.date));
      const previous = series.days.filter(day => previousDateSet.has(day.date));
      const means = (days: readonly HealthQuantityDay[]) =>
        average(days.map(day => (step ? day.sum : day.mean)));
      const before = means(previous),
        after = means(recent);
      return {
        concept: series.concept,
        unit: series.unit,
        sensorSeries: index + 1,
        semantics: step
          ? 'separate_sensor_sample_sums_not_merged_health_daily_totals'
          : 'separate_sensor_daily_measurements',
        ...quantityStatistics(series.days, step, dates),
        ...quantityNumericFacts(report, series, step, numeric),
        missingCalendarDays: dates.length - series.days.length,
        recordCoverage: recordCoverage(
          dates,
          new Set(series.days.map(day => day.date)),
        ),
        comparison: {
          method: step ? 'mean_of_daily_sample_sums' : 'mean_of_daily_means',
          previousPeriod: datePeriod(previousDates),
          recentPeriod: datePeriod(recentDates),
          previousRecordedDays: previous.length,
          recentRecordedDays: recent.length,
          previousMean: before,
          recentMean: after,
          difference:
            before !== null && after !== null ? round(after - before) : null,
        },
        ...(detail === 'weekly' && !omitRows
          ? {
              weeks: weeks.map(week => ({
                fromDate: week[0],
                toDate: week.at(-1),
                ...quantityStatistics(
                  series.days.filter(day => week.includes(day.date)),
                  step,
                ),
              })),
            }
          : {}),
        ...(detail === 'daily' && !omitRows
          ? {
              days: series.days.map(day => ({
                ...day,
                mean: round(day.mean),
                sum: round(day.sum),
              })),
            }
          : {}),
      };
    }),
    medications: report.medications.map(medication =>
      projectHealthMedication(medication, report.window.timeZone),
    ),
    ...(report.doseHistory ? { doseHistory: report.doseHistory } : {}),
    sleep: {
      semantics:
        'observed_asleep_interval_union_by_calendar_day_not_complete_nights',
      ...(publishAsleepTotal
        ? { observedAsleepSeconds: Number(observedAsleepSeconds.toFixed(3)) }
        : {}),
      ...(publishAsleepTotal && {
        ...datedSleepExtrema(report),
        ...sleepNumericFacts(report, numeric),
      }),
      recordedDays: asleepDays.length,
      missingCalendarDays: dates.length - asleepDays.length,
      recordCoverage: recordCoverage(
        dates,
        new Set(asleepDays.map(day => day.date)),
      ),
      meanRecordedDailyMinutes: average(
        asleepDays.map(day => day.asleepSeconds / 60),
      ),
      ...meanCoverage(dates, asleepDays.length),
      stageMinutes: Object.fromEntries(
        [...new Set(report.sleep.flatMap(day => Object.keys(day.stages)))]
          .sort()
          .map(stage => [
            stage,
            round(
              report.sleep.reduce(
                (sum, day) => sum + (day.stages[stage] ?? 0),
                0,
              ) / 60,
            ),
          ]),
      ),
      overlappingStageMinutes: round(
        report.sleep.reduce(
          (sum, day) => sum + day.overlappingStageSeconds,
          0,
        ) / 60,
      ),
      ...(detail === 'summary' || omitRows
        ? {}
        : {
            days: report.sleep.map(day => ({
              date: day.date,
              minutes: round(day.asleepSeconds / 60),
              stages: day.stages,
            })),
          }),
    },
    symptoms: {
      entryCount: report.symptoms.entryCount,
      recordedDays: report.symptoms.recordedDays,
      ...symptomDays(report, dates),
      latest: report.symptoms.latest,
    },
    limitations: [
      ...report.limitations,
      'unrecorded_days_are_unknown_not_zero_or_missed_doses',
      ...(report.quantities.some(series => series.concept === 'heart_rate')
        ? [
            'heart_rate_workout_overlap_is_temporal_only_not_exercise_causation_or_abnormality',
            'workout_intervals_can_include_pauses_partial_overlap_does_not_attribute_the_whole_heart_rate_sample',
            'no_recorded_workout_overlap_is_not_resting_heart_rate_or_proof_of_inactivity_recovery_may_follow_workouts',
            'unknown_activity_includes_missing_intervals_no_available_workouts_or_samples_extending_beyond_period_no_permission_inference',
          ]
        : []),
      'medication_registration_and_current_confirmation_are_distinct_from_individual_dose_completion',
      ...(report.quantities.some(
        series =>
          series.concept === 'step_count' ||
          series.concept === 'workout_duration',
      )
        ? [
            'sensor_step_sample_sums_may_overlap_do_not_add_series_or_infer_complete_daily_totals',
            'workout_durations_are_source_samples_may_overlap_and_are_assigned_to_start_day_without_proration',
          ]
        : []),
    ],
  };
}
