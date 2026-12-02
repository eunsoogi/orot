import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import {
  createRecordRepository,
  runMigrations,
  type HealthObservationPageLoader,
} from '@orot/storage';
import { healthObservation } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { ChartPlot } from '../../ui/charts';
import { HealthRecordsLibraryScreen } from '../HealthRecordsLibraryScreen';

test('the Records Workouts tab plots one daily series, retaining all original sessions', async () => {
  const { database, close } = openSqliteTestDatabase(':memory:');
  try {
    await runMigrations(database);
    const repository = createRecordRepository(database);
    const now = new Date();
    const day = new Date(now);
    day.setDate(day.getDate() - 2);
    day.setHours(12, 0, 0, 0);
    const at = day.toISOString();
    const sessions = [
      ['watch-run', 'Watch', 30],
      ['phone-bike', 'Phone', 40],
      ['gym-session', 'Gym', 13],
    ] as const;
    for (const [id, source, amount] of sessions)
      await repository.put('health_observation', {
        ...healthObservation(id, 'workout_duration', at),
        ingestedAt: now.toISOString(),
        value: { kind: 'quantity', unit: 'min', amount },
        provenance: {
          origin: 'imported',
          sourceRecordIds: [id],
          source: {
            system: 'healthkit',
            sourceIdentifier: source,
            productType: source,
          },
        },
      });
    const loadObservations: HealthObservationPageLoader = Object.assign(
      (...[cursor, filter]: Parameters<HealthObservationPageLoader>) =>
        repository.listHealthObservationPage(cursor, 50, filter),
      { readMonthChart: repository.listHealthObservationMonthChart },
    );
    const onOpenDetail = jest.fn();
    const view = await render(
      <HealthRecordsLibraryScreen
        loadObservations={loadObservations}
        onBack={jest.fn()}
        onOpenHealthImport={jest.fn()}
        onOpenDetail={onOpenDetail}
      />,
    );
    try {
      await fireEvent.press(
        screen.getByTestId('health-record-filter-workouts'),
      );
      await waitFor(() => {
        const plot = screen
          .UNSAFE_getAllByType(ChartPlot)
          .find(
            item => item.props.testID === 'health-record-chart-values-workouts',
          );
        expect(plot?.props.data.coverage.status).toBe('ready');
        const series = plot?.props.data.series;
        expect(series).toHaveLength(1);
        expect(series?.[0]).toMatchObject({
          unit: 'min',
          points: [{ value: 83 }],
        });
        for (const [, source] of sessions)
          expect(series?.[0]?.points[0]?.source).toContain(source);
      });
      await fireEvent.press(
        screen.getByTestId('health-record-open-detail-workouts'),
      );
      expect(onOpenDetail).toHaveBeenCalledWith({
        category: 'workouts',
        period: 'month',
      });
      const raw = await loadObservations(null, {
        category: 'workouts',
        toInclusive: now.toISOString(),
      });
      expect(raw.records.map(row => row.id).sort()).toEqual(
        sessions.map(([id]) => id).sort(),
      );
    } finally {
      await view.unmount();
    }
  } finally {
    close();
  }
});
