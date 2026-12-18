import { HealthRecordsMonthChartPanel } from '../HealthRecordsMonthChartPanel';
import type { HealthMonthChartLoader } from '../ownedHealthMonthChart';
import { notifyLocalSourceDeleted } from '../../storage/localDataClearEvents';
import { deferred } from '../../calendar/testSupport/calendarAutoSyncFixtures';
import { act, fireEvent, render } from '@testing-library/react-native';
import type { HealthObservationPageLoader } from '@orot/storage';
import { HealthRecordsLibraryScreen } from '../HealthRecordsLibraryScreen';

jest.mock('../../ui/charts', () => ({
  ChartPlot: ({
    data,
  }: {
    data: { series: { points: { x: string; value: number }[] }[] };
  }) => {
    const { Text } = require('react-native');
    return (
      <Text>
        {data.series
          .flatMap(s => s.points)
          .map(p => p.value)
          .join(',')}
      </Text>
    );
  },
}));

test('records chart uses actual month projection while opening the ordinary indexed detail route', async () => {
  const readMonthChart = jest.fn(async () => ({
    kind: 'quantity' as const,
    rows: [
      {
        effectiveAt: '2026-11-01T00:00:00Z',
        concept: 'blood pressure systolic',
        unit: 'mmHg',
        source: '[]',
        sampleCount: 2,
        min: 105,
        max: 125,
        mean: 115,
        sum: 230,
      },
    ],
  }));
  const load: HealthObservationPageLoader = Object.assign(
    jest.fn(async () => ({
      records: [],
      nextCursor: {
        effectiveAt: '2026-11-22T06:30:00Z',
        id: 'dense-newest-cutoff',
      },
    })),
    { readMonthChart },
  );
  const onOpenDetail = jest.fn();
  const view = await render(
    <HealthRecordsLibraryScreen
      onBack={() => {}}
      onOpenHealthImport={() => {}}
      onOpenDetail={onOpenDetail}
      loadObservations={load}
      loadMedicationData={async () => ({ definitions: [], doseEvents: [] })}
    />,
  );
  expect(await view.findByText('115')).toBeVisible();
  expect(readMonthChart).toHaveBeenCalledTimes(1);
  const [category, window] = readMonthChart.mock.calls[0] as unknown as [
    string,
    { fromInclusive: string; toInclusive: string },
  ];
  expect(category).toBe('blood_pressure');
  expect(load).toHaveBeenCalledWith(null, { category, ...window });
  await fireEvent.press(
    view.getByTestId('health-record-open-detail-blood_pressure'),
  );
  expect(onOpenDetail).toHaveBeenCalledWith({
    category: 'blood_pressure',
    period: 'month',
  });
});

test('retains an ordinary chart during same-window refresh and ignores a proved unrelated deletion', async () => {
  const window = {
    fromInclusive: '2026-11-01T00:00:00Z',
    toInclusive: '2026-11-30T00:00:00Z',
  };
  const row = {
    effectiveAt: '2026-11-08T08:00:00Z',
    concept: 'heart_rate',
    unit: 'count/min',
    source: '[]',
    sampleCount: 1,
    min: 70,
    max: 70,
    mean: 70,
    sum: 70,
  };
  const result = { kind: 'quantity' as const, rows: [row] };
  const held = deferred<typeof result>();
  const load = jest
    .fn(async () => result)
    .mockImplementationOnce(async () => result)
    .mockImplementationOnce(() => held.promise);
  const page = (revision: number, read = load) => (
    <HealthRecordsMonthChartPanel
      window={window}
      category="heart_rate"
      load={read}
      refreshRevision={revision}
    />
  );
  const view = await render(page(0));
  expect(await view.findByText('70')).toBeVisible();
  await act(() =>
    notifyLocalSourceDeleted('local', new Set(['unrelated']), {
      records: new Map([
        ['unrelated', { kind: 'health_observation', concept: 'body_mass' }],
      ]),
    }),
  );
  expect(load).toHaveBeenCalledTimes(1);
  await view.rerender(page(1));
  expect(load).toHaveBeenCalledTimes(2);
  expect(view.getByText('70')).toBeVisible();
  await act(() =>
    held.resolve({
      ...result,
      rows: [{ ...row, min: 74, max: 74, mean: 74, sum: 74 }],
    }),
  );
  expect(await view.findByText('74')).toBeVisible();

  const replacement = deferred<typeof result>();
  const otherLoad = jest.fn(() => replacement.promise);
  await view.rerender(page(2, otherLoad));
  expect(otherLoad).toHaveBeenCalledTimes(1);
  expect(view.queryByText('74')).toBeNull();
  await act(() =>
    replacement.resolve({
      ...result,
      rows: [{ ...row, min: 78, max: 78, mean: 78, sum: 78 }],
    }),
  );
  expect(await view.findByText('78')).toBeVisible();
  await view.unmount();
});

test.each(['remove', 'replace'] as const)(
  'held protected acquisition cannot become an injected fallback when its method changes: %s',
  async mode => {
    const window = {
      fromInclusive: '2026-11-01T00:00:00Z',
      toInclusive: '2026-11-30T00:00:00Z',
    };
    const result = {
      kind: 'quantity' as const,
      rows: [
        {
          effectiveAt: '2026-11-08T08:00:00Z',
          concept: 'heart_rate',
          unit: 'count/min',
          source: '[]',
          sampleCount: 1,
          min: 70,
          max: 70,
          mean: 70,
          sum: 70,
        },
      ],
    };
    const held = deferred<null>();
    const fallback = jest.fn(() => new Promise<typeof result>(() => {}));
    let ownerCurrent = true;
    const acquire = jest
      .fn()
      .mockResolvedValueOnce({
        identity: {},
        current: () => ownerCurrent,
        confirm: async (owns: () => boolean) => owns(),
        read: async () => result,
      })
      .mockImplementationOnce(() => held.promise);
    const load: HealthMonthChartLoader = Object.assign(fallback, {
      openOwnedRead: acquire,
    });
    const panel = (refreshRevision: number) => (
      <HealthRecordsMonthChartPanel
        category="heart_rate"
        load={load}
        window={window}
        refreshRevision={refreshRevision}
      />
    );
    const view = await render(panel(0));
    expect(await view.findByText('70')).toBeVisible();
    await view.rerender(panel(1));
    expect(acquire).toHaveBeenCalledTimes(2);
    const replacement = jest.fn(async () => undefined);
    if (mode === 'remove') delete load.openOwnedRead;
    else load.openOwnedRead = replacement;
    await act(() => held.resolve(null));
    expect(fallback).not.toHaveBeenCalled();
    expect(replacement).not.toHaveBeenCalled();

    ownerCurrent = false;
    await view.rerender(panel(1));
    expect(view.queryByText('70')).toBeNull();
    await view.unmount();
  },
);
