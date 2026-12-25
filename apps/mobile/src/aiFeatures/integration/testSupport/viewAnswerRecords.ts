import type { RecordRepository, SqlDatabase } from '@orot/storage';
import { commonObservationRecordId } from '../../../healthkit/commonObservations/mapper';
import { saveOverviewMetricSelection } from '../../../routes/overview/metricSelection';
import {
  one,
  workoutObservationAt,
} from '../../../routes/overview/testSupport/overviewWorkoutCardHarness';
import { guardedNativeDatabase } from '../../../storage/protectedReadEpoch';
import { createProtectedOverviewWorkoutHeartRateSource } from '../protectedOverviewWorkoutHeartRateSource';

const hour = 3_600_000;
/** A workout that Apple Health measured, for the heart rate during it. */
export const putMeasuredWorkout = (records: Records) =>
  records.put(
    'health_observation',
    workoutObservationAt(one, viewClock.getTime() - hour),
  );
/** The app's workout source with its own count of writes. The app refuses this
 * read beside any write, so what a turn stores about itself can end it. These
 * conversations ask what the source opens, not whether that read succeeds. */
export const workoutSourceBesideWrites = (database: SqlDatabase) => ({
  readOverviewWorkoutHeartRateSource:
    createProtectedOverviewWorkoutHeartRateSource(
      guardedNativeDatabase(database),
      () => true,
    ),
});
/** The local afternoon of these conversations. */
export const viewClock = new Date(2035, 0, 21, 16);
const daysAgo = (days: number, hours: number) =>
  new Date(2035, 0, 21 - days, hours);

type Records = RecordRepository;
type Source = { readonly id: string; readonly appointment?: true };
type View = {
  /** One record that the answer uses. A view without one shows an earlier AI
   * result, which these conversations do not have. */
  readonly source?: Source;
  /** The name the model asks for, when two sources share one view. */
  readonly view?: string;
  /** The tool that offers a view of an earlier AI result. */
  readonly tool?: string;
  /** What the view needs next to its name. */
  readonly arguments?: Readonly<Record<string, unknown>>;
};
const heartRate = (days: number, category = 'ordinary_average') => ({
  window: {
    fromInclusive: daysAgo(days, 0).toISOString(),
    toExclusive: daysAgo(-1, 0).toISOString(),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    heartRate: category,
  },
});

/** Overview figures and the next appointment, computed or selected by the app. */
export const overviewViews = {
  overview_steps: { source: { id: 'steps-1' } },
  overview_body_mass: { source: { id: 'mass-1' } },
  next_appointment: { source: { id: 'visit-1', appointment: true } },
  overview_sleep_episode: { source: { id: 'sleep-1' } },
  overview_workout_duration: { source: { id: 'workout-1' } },
  overview_steps_comparison: { source: { id: 'steps-1' } },
  overview_body_mass_comparison: { source: { id: 'mass-1' } },
  overview_sleep_comparison: { source: { id: 'sleep-1' } },
  overview_workout_duration_comparison: { source: { id: 'workout-1' } },
  overview_blood_pressure_comparison: { source: { id: 'systolic-1' } },
} satisfies Record<string, View>;
/** Views of an earlier saved AI result (`earlierViewResults.ts`). */
export const earlierResultViews = {
  overview_daily_report: { tool: 'local-generated-artifacts' },
  overview_possibility: { tool: 'local-conversation-artifacts' },
  prepared_visit_questions: { tool: 'local-conversation-artifacts' },
} satisfies Record<string, View>;
export const viewFixtures: Readonly<Record<string, View | undefined>> = {
  ...overviewViews,
  health_overview: { source: { id: 'steps-1' } },
  overview_heart_rate: { source: { id: 'heart-1' }, arguments: heartRate(2) },
  overview_heart_rate_comparison: {
    source: { id: 'heart-1' },
    arguments: heartRate(16),
  },
  workout_heart_rate: {
    view: 'overview_heart_rate',
    source: { id: commonObservationRecordId('workouts', one) },
    arguments: heartRate(1, 'workout_heart_rate'),
  },
  ...earlierResultViews,
};
/** Every record source of a turn, with the tool that reads it. */
export const recordViews = [
  ...Object.keys(overviewViews).map(view => ({
    tool: 'local-personal-records',
    view,
  })),
  ...[
    'overview_heart_rate',
    'overview_heart_rate_comparison',
    'workout_heart_rate',
  ].map(view => ({ tool: 'local-health-context', view })),
];

/** One value in each of the two compared weeks for every Overview figure. */
export async function seedViewRecords(records: Records) {
  await saveOverviewMetricSelection(records, [
    'sleep',
    'heartRate',
    'bodyMass',
    'steps',
    'workouts',
    'bloodPressure',
  ]);
  for (const [index, day] of [2, 9].entries()) {
    const n = index + 1;
    const put = (
      name: string,
      concept: string,
      value: { kind: 'text'; text: string } | readonly [number, string],
      times: { from?: number; until?: number; pair?: string } = {},
    ) => {
      const time = daysAgo(day, times.from ?? 9).toISOString();
      const id = `${name}-${n}`;
      return records.put('health_observation', {
        id,
        concept,
        effectiveAt: time,
        recordedAt: time,
        ingestedAt: time,
        ...(times.until
          ? { endedAt: daysAgo(day, times.until).toISOString() }
          : {}),
        observationKind: 'measurement',
        value:
          'kind' in value
            ? value
            : { kind: 'quantity', amount: value[0], unit: value[1] },
        reviewState: { status: 'unreviewed' },
        provenance: {
          origin: 'imported',
          sourceRecordIds: times.pair ? [`${times.pair}-${n}`, id] : [],
          source: { system: 'healthkit', sourceIdentifier: 'synthetic-sensor' },
        },
      });
    };
    await put('steps', 'step_count', [4000 + n, 'count']);
    await put('mass', 'body_mass', [70 + n, 'kg']);
    await put(
      'sleep',
      'HKCategoryTypeIdentifierSleepAnalysis',
      { kind: 'text', text: 'asleepCore' },
      { from: 1, until: 7 },
    );
    await put('workout', 'workout_duration', [30 + n, 'min']);
    await put('heart', 'heart_rate', [70 + n, 'count/min']);
    const pair = { pair: 'pressure' };
    await put('systolic', 'blood pressure systolic', [120 + n, 'mmHg'], pair);
    await put('diastolic', 'blood pressure diastolic', [80 + n, 'mmHg'], pair);
  }
  const visit = viewClock.getTime() + 24 * hour;
  await records.put('appointment', {
    id: 'visit-1',
    effectiveAt: new Date(visit).toISOString(),
    endsAt: new Date(visit + hour).toISOString(),
    recordedAt: viewClock.toISOString(),
    ingestedAt: viewClock.toISOString(),
    provenance: { origin: 'user_reported', sourceRecordIds: [] },
    reviewState: { status: 'unreviewed' },
    status: 'scheduled',
    clinicLabel: 'Synthetic clinic',
    calendarEventIdentifier: 'synthetic-calendar',
    calendarEventSnapshot: {
      title: 'Synthetic visit',
      timeZoneIdentifier: 'Asia/Seoul',
      isAllDay: false,
      occurrenceDate: null,
      isDetached: false,
      recurrenceRules: [],
    },
  });
}

/** Deletes or edits the one record that `viewFixtures` names for a view. */
export async function changeSource(
  records: Records,
  view: string,
  how: 'delete' | 'edit',
) {
  const { id, appointment } = viewFixtures[view]!.source!;
  const table = appointment ? 'appointment' : 'health_observation';
  if (how === 'delete') return records.delete(table, id);
  if (appointment) {
    const row = (await records.get('appointment', id))!;
    return records.put('appointment', { ...row, clinicLabel: 'Edited' });
  }
  const row = (await records.get('health_observation', id))!;
  const { value } = row;
  return records.put('health_observation', {
    ...row,
    value:
      value.kind === 'quantity'
        ? { ...value, amount: value.amount + 5 }
        : { kind: 'text', text: 'asleepREM' },
  });
}
