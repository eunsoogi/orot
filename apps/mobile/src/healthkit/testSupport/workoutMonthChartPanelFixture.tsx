import { fireEvent, screen, within } from '@testing-library/react-native';
import type { HealthObservationPageLoader } from '@orot/storage';
import { renderWithRootSafeArea } from '../../../test-support/safeAreaTestProviders';
import { HealthRecordsLibraryScreen } from '../HealthRecordsLibraryScreen';
import { resultFor } from '../../routes/overview/testSupport/overviewWorkoutCardHarness';

/** Keep the generic month read pending so the dedicated Workout read owns its chart. */
export function createWorkoutMonthChartLoader(): HealthObservationPageLoader {
  return Object.assign(
    jest.fn(async () => ({ records: [], nextCursor: null })),
    { readMonthChart: jest.fn(async () => new Promise<never>(() => {})) },
  );
}

/** Answer the synthetic dedicated Workout query with a day in its requested time zone. */
export async function availableWorkoutMonthChart(
  request: Parameters<typeof resultFor>[0] & {
    recordsMonthChart?: { readonly timeZone: string };
  },
) {
  const timeZone = request.recordsMonthChart?.timeZone;
  if (!timeZone)
    throw new Error(
      'Expected a synthetic Workout month request with a time zone.',
    );
  const period = resultFor(request);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(period.firstSampleAtMs));
  const part = (type: string) => parts.find(item => item.type === type)?.value;
  const date = [part('year'), part('month'), part('day')].join('-');
  return {
    ...period,
    lastSampleAtMs: period.firstSampleAtMs,
    mean: 120.99,
    timeZone,
    days: [{ date, sampleCount: 5, minimum: 60, mean: 120.99, maximum: 180 }],
  };
}

const loader = createWorkoutMonthChartLoader();
export const chart = () =>
  within(screen.getByTestId('health-records-workout-month-heart-rate'));
export const retry = 'health-records-workout-heart-rate-retry';

export async function openWorkoutFilter() {
  const view = await renderWithRootSafeArea(
    <HealthRecordsLibraryScreen
      loadObservations={loader}
      onBack={jest.fn()}
      onOpenHealthImport={jest.fn()}
      onOpenDetail={jest.fn()}
    />,
  );
  await fireEvent.press(screen.getByTestId('health-record-filter-workouts'));
  return view;
}
