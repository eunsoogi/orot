import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { importedDoseEvent } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { deferred } from '../../../test-support/deferred';
import type { NavigationRouteActions } from '../../navigation/NavigationRouteAdapter';
import type { AppNavigationRoute } from '../../routes/appNavigationRoute';
import { HealthRecordsRoute } from '../../routes/HealthRecordsRoute';
import { mapBloodPressureCorrelation } from '../bloodPressure/mapper';
import { correlationAt } from '../bloodPressure/testSupport';
import { HealthRecordsDetailScreen } from '../HealthRecordsDetailScreen';
import type { HealthRecordPeriod } from '../healthRecordsLibraryModel';
import { HealthRecordsMedicationDetailScreen } from '../HealthRecordsMedicationDetailScreen';

const recentAt = new Date(Date.now() - 60_000).toISOString();
const olderAt = new Date(Date.now() - 150 * 86_400_000).toISOString();
const pressure = (id: string, at: string) =>
  mapBloodPressureCorrelation(correlationAt(id, at), at).observations;
const unreadable = () => {
  throw new Error('read failed');
};
const row = (index: number) =>
  screen.queryByTestId(`health-record-row-${index}-systolic`);

type Page = {
  records: ReturnType<typeof pressure>;
  nextCursor: null;
};

test('a wider period keeps the loaded rows until its page adds the older ones', async () => {
  const recent = pressure('recent', recentAt);
  const next = deferred<Page>();
  const load = jest
    .fn()
    .mockResolvedValueOnce({ records: recent, nextCursor: null })
    .mockReturnValueOnce(next.promise);
  const detail = (period: HealthRecordPeriod) => (
    <HealthRecordsDetailScreen
      loadObservations={load}
      onBack={jest.fn()}
      onSelectionChange={jest.fn()}
      selection={{ category: 'blood_pressure', period }}
    />
  );
  const view = await render(detail('month'));
  await screen.findByTestId('health-record-row-0-systolic');
  await view.rerender(detail('year'));
  expect(row(0)).not.toBeNull();
  // The kept rows are announced as partial, never as the whole period.
  expect(screen.getByTestId('health-records-detail-loading')).toBeTruthy();
  expect(screen.queryByTestId('health-records-detail-empty')).toBeNull();
  await act(async () =>
    next.resolve({
      records: [...recent, ...pressure('older', olderAt)],
      nextCursor: null,
    }),
  );
  expect(row(1)).not.toBeNull();
  expect(screen.queryByTestId('health-records-detail-loading')).toBeNull();
  expect(load).toHaveBeenCalledTimes(2);

  // A narrower period hides older rows at once, and a failed read keeps none.
  const failing = deferred();
  load.mockReset().mockReturnValueOnce(failing.promise.then(unreadable));
  await view.rerender(detail('month'));
  expect(row(0)).not.toBeNull();
  expect(row(1)).toBeNull();
  await act(async () => failing.resolve());
  expect(row(0)).toBeNull();
  expect(screen.getByRole('alert')).toBeTruthy();
});

test('another category never shows the previous rows while it is read', async () => {
  const load = jest
    .fn()
    .mockResolvedValueOnce({
      records: pressure('recent', recentAt),
      nextCursor: null,
    })
    .mockReturnValue(deferred<Page>().promise);
  const detail = (category: 'blood_pressure' | 'steps') => (
    <HealthRecordsDetailScreen
      loadObservations={load}
      onBack={jest.fn()}
      onSelectionChange={jest.fn()}
      selection={{ category, period: 'month' }}
    />
  );
  const view = await render(detail('blood_pressure'));
  await screen.findByTestId('health-record-row-0-systolic');
  await view.rerender(detail('steps'));
  expect(screen.queryByTestId('health-record-row-0')).toBeNull();
  await view.rerender(detail('blood_pressure'));
  expect(row(0)).toBeNull();
});

test('medication periods keep loaded doses during the read and drop them on failure', async () => {
  const next = deferred();
  const load = jest
    .fn()
    .mockResolvedValueOnce({
      definitions: [],
      doseEvents: [importedDoseEvent('recent-dose', recentAt, 'taken')],
    })
    .mockReturnValueOnce(next.promise.then(unreadable));
  const detail = (period: HealthRecordPeriod) => (
    <HealthRecordsMedicationDetailScreen
      loadMedicationData={load}
      onBack={jest.fn()}
      onSelectionChange={jest.fn()}
      selection={{ category: 'medications', period }}
    />
  );
  const status = () =>
    screen.queryByTestId('health-record-medication-row-0-status');
  const view = await render(detail('month'));
  await screen.findByTestId('health-record-medication-row-0-status');
  await view.rerender(detail('year'));
  expect(status()).not.toBeNull();
  expect(screen.getByTestId('health-records-detail-loading')).toBeTruthy();
  await act(async () => next.resolve());
  expect(status()).toBeNull();
  expect(screen.getByRole('alert')).toBeTruthy();
});

test.each(['blood_pressure', 'medications'] as const)(
  'the %s detail route slides its period capsule without replacing the screen',
  async category => {
    const loadObservations = jest.fn(async () => ({
      records: pressure('recent', recentAt),
      nextCursor: null,
    }));
    const loadMedicationData = jest.fn(async () => ({
      definitions: [],
      doseEvents: [importedDoseEvent('recent-dose', recentAt, 'taken')],
    }));
    const detail = (period: HealthRecordPeriod) => (
      <HealthRecordsRoute
        actions={{} as NavigationRouteActions<AppNavigationRoute>}
        loadObservations={loadObservations}
        loadMedicationData={loadMedicationData}
        onSelectionChange={jest.fn()}
        route="health-records-detail"
        selection={{ category, period }}
      />
    );
    const view = await render(detail('month'));
    const load =
      category === 'medications' ? loadMedicationData : loadObservations;
    const frames = { month: 0, year: 216 };
    for (const [id, x] of Object.entries(frames))
      await fireEvent(
        screen.getByTestId(`health-record-period-${id}`),
        'layout',
        { nativeEvent: { layout: { x, y: 4, width: 72, height: 44 } } },
      );
    await view.rerender(detail('year'));
    expect(
      screen.getByTestId('health-record-period-selection-glass', {
        includeHiddenElements: true,
      }).props.selectionTarget,
    ).toMatchObject({
      x: frames.year,
      animated: true,
      origin: { x: frames.month },
    });
    // One page for each period: staying mounted adds no read.
    expect(load).toHaveBeenCalledTimes(2);
  },
);
