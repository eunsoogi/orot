import { fireEvent, screen, within } from '@testing-library/react-native';
import type { HealthObservationPageLoader } from '@orot/storage';
import { renderWithRootSafeArea } from '../../../test-support/safeAreaTestProviders';
import { HealthRecordsLibraryScreen } from '../HealthRecordsLibraryScreen';

const loader: HealthObservationPageLoader = Object.assign(
  jest.fn(async () => ({ records: [], nextCursor: null })),
  { readMonthChart: jest.fn(async () => new Promise<never>(() => {})) },
);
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
