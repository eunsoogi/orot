import { render, screen } from '@testing-library/react-native';
import type { HealthObservation } from '@orot/domain';
import { HealthRecordsDetailScreen } from '../../src/healthkit/HealthRecordsDetailScreen';
import { buildHealthRecordsDetailRows } from '../../src/healthkit/healthRecordsDetailModel';
import { healthObservationFixturePages } from '../../src/healthkit/healthObservationFixturePages';
import { safeAreaBloodPressureObservations } from '../safeAreaBloodPressureFixture';

// The native safe area test opens this detail with its default one month period.
async function renderDetail(read: () => readonly HealthObservation[]) {
  await render(
    <HealthRecordsDetailScreen
      loadObservations={healthObservationFixturePages(async () => read())}
      onBack={jest.fn()}
      onSelectionChange={jest.fn()}
      selection={{ category: 'blood_pressure', period: 'month' }}
    />,
  );
}

test('shows the seeded readings in the default period of the detail', async () => {
  await renderDetail(() => safeAreaBloodPressureObservations(new Date()));
  expect(await screen.findByTestId('health-record-row-0')).toBeTruthy();
  expect(screen.getByText('12개 기록')).toBeTruthy();
  expect(screen.queryByTestId('health-records-detail-empty')).toBeNull();
});

test('shows the empty message and no row without seeded readings', async () => {
  await renderDetail(() => []);
  expect(await screen.findByTestId('health-records-detail-empty')).toBeTruthy();
  expect(screen.getByText('0개 기록')).toBeTruthy();
  expect(screen.queryByTestId('health-record-row-0')).toBeNull();
});

test.each(['2026-12-30T09:00:00.000Z', '2027-03-01T00:00:30.000Z'])(
  'keeps twelve distinct readings in the month before %s',
  now => {
    const rows = buildHealthRecordsDetailRows(
      'blood_pressure',
      safeAreaBloodPressureObservations(new Date(now)),
      'month',
      now,
      'Asia/Seoul',
    );
    expect(rows).toHaveLength(12);
  },
);
