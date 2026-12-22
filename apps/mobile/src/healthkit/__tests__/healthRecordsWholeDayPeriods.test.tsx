import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { HealthObservationPageLoader } from '@orot/storage';
import { importedDoseEvent } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { deviceTimeZone } from '../../i18n/civilTime';
import { phases } from '../../calendar/testSupport/schedulePhases';
import { mapBloodPressureCorrelation } from '../bloodPressure/mapper';
import { correlationAt } from '../bloodPressure/testSupport';
import { HealthRecordsDetailScreen } from '../HealthRecordsDetailScreen';
import { HealthRecordsLibraryScreen } from '../HealthRecordsLibraryScreen';
import { HealthRecordsMedicationDetailScreen } from '../HealthRecordsMedicationDetailScreen';
import {
  filterObservationsByPeriod,
  healthRecordPeriodStart,
} from '../healthRecordsLibraryModel';
import { buildHealthRecordsMedicationDetailRows } from '../healthRecordsMedicationDetailModel';

jest.mock('../../i18n/civilTime', () => ({
  ...jest.requireActual('../../i18n/civilTime'),
  deviceTimeZone: jest.fn(),
}));

const zone = jest.mocked(deviceTimeZone);
// 15:00 on December 22 in Seoul.
const now = '2026-12-22T06:00:00.000Z';
const monthStart = '2026-11-22T15:00:00.000Z';
const beforeStart = '2026-11-22T14:59:59.999Z';

const pressure = (at: string) =>
  mapBloodPressureCorrelation(correlationAt('pressure-' + at, at), at)
    .observations;

beforeEach(() => {
  zone.mockReturnValue('Asia/Seoul');
  jest.useFakeTimers({ now: Date.parse(now) });
});
afterEach(() => jest.useRealTimers());

test.each([
  ['month', '2026-11-22T15:00:00.000Z'],
  ['three_months', '2026-09-22T15:00:00.000Z'],
  ['six_months', '2026-06-22T15:00:00.000Z'],
  ['year', '2025-12-22T15:00:00.000Z'],
] as const)('%s starts at local midnight for the whole day', (period, from) => {
  for (const at of ['2026-12-21T15:00:00.000Z', now, '2026-12-22T14:59:59Z'])
    expect(healthRecordPeriodStart(period, at)?.toISOString()).toBe(from);
});

test.each([
  ['month', '2026-03-31', '2026-03-01'],
  ['three_months', '2026-05-31', '2026-03-01'],
  ['six_months', '2028-08-31', '2028-03-01'],
  ['month', '2028-03-29', '2028-03-01'],
  ['month', '2026-01-15', '2025-12-16'],
  ['year', '2028-02-29', '2027-03-01'],
  ['year', '2026-12-31', '2026-01-01'],
] as const)('%s ending %s starts on %s', (period, today, from) => {
  expect(
    healthRecordPeriodStart(period, today + 'T12:00:00Z', 'UTC')?.toISOString(),
  ).toBe(from + 'T00:00:00.000Z');
});

test.each([
  [23, 'month', '2026-04-07', '2026-03-08T05:00:00.000Z'],
  [25, 'three_months', '2027-01-31', '2026-11-01T04:00:00.000Z'],
] as const)(
  'a first day of %i hours is included whole',
  (hours, period, today, from) => {
    const at = today + 'T17:00:00.000Z';
    const start = healthRecordPeriodStart(period, at, 'America/New_York')!;
    const nextDay = healthRecordPeriodStart(
      period,
      new Date(Date.parse(at) + 86_400_000).toISOString(),
      'America/New_York',
    )!;
    expect(start.toISOString()).toBe(from);
    expect((nextDay.getTime() - start.getTime()) / 3_600_000).toBe(hours);
    const [first] = pressure(from);
    const rows = [-1, 0, hours * 3_600_000 - 1].map((offset, index) => ({
      ...first!,
      id: String(index),
      effectiveAt: new Date(start.getTime() + offset).toISOString(),
    }));
    expect(
      filterObservationsByPeriod(rows, period, at, 'America/New_York').map(
        row => row.id,
      ),
    ).toEqual(['2', '1']);
  },
);

test('only the start moves: future records stay out and all has no start', () => {
  const [row] = pressure(now);
  const rows = [beforeStart, monthStart, now, '2026-12-22T06:00:00.001Z'].map(
    effectiveAt => ({ ...row!, id: effectiveAt, effectiveAt }),
  );
  const ids = (period: 'month' | 'all') =>
    filterObservationsByPeriod(rows, period, now).map(item => item.id);
  expect(ids('month')).toEqual([now, monthStart]);
  expect(ids('all')).toEqual([now, monthStart, beforeStart]);
  expect(healthRecordPeriodStart('all', now)).toBeNull();

  const doseEvents = rows.map(item =>
    importedDoseEvent(item.id, item.effectiveAt, 'taken'),
  );
  expect(
    buildHealthRecordsMedicationDetailRows(
      { definitions: [], doseEvents },
      'month',
      now,
    ).map(item => item.doseEvent.effectiveAt),
  ).toEqual([now, monthStart]);
});

const library = (
  loadObservations: HealthObservationPageLoader,
  loadMedicationData?: jest.Mock,
) => (
  <HealthRecordsLibraryScreen
    loadObservations={loadObservations}
    loadMedicationData={loadMedicationData}
    onBack={jest.fn()}
    onOpenHealthImport={jest.fn()}
    onOpenDetail={jest.fn()}
  />
);

test('category pages, both details and the medication summary read from the same start', async () => {
  const observations = jest.fn(async () => ({ records: [], nextCursor: null }));
  const medications = jest.fn(async () => ({
    definitions: [],
    doseEvents: [],
    nextCursor: null,
  }));
  const range = expect.objectContaining({
    fromInclusive: monthStart,
    toInclusive: now,
  });
  await (await render(library(observations, medications))).unmount();
  expect(observations.mock.calls.length).toBeGreaterThan(1);
  for (const call of observations.mock.calls)
    expect(call).toEqual([null, range]);
  expect(medications.mock.calls).toEqual([[range]]);
  observations.mockClear();
  medications.mockClear();

  const common = { onBack: jest.fn(), onSelectionChange: jest.fn() };
  await (
    await render(
      <HealthRecordsDetailScreen
        {...common}
        loadObservations={observations}
        selection={{ category: 'blood_pressure', period: 'month' }}
      />,
    )
  ).unmount();
  expect(observations.mock.calls).toEqual([[null, range]]);
  await render(
    <HealthRecordsMedicationDetailScreen
      {...common}
      loadMedicationData={medications}
      selection={{ category: 'medications', period: 'month' }}
    />,
  );
  expect(medications.mock.calls).toEqual([[range]]);
});

/** Lock, cross midnight, change timezone and return, as on an overnight flight. */
async function returnNextDayElsewhere(move: ReturnType<typeof phases>) {
  await act(() => move('inactive'));
  await act(() => move('background'));
  jest.setSystemTime(Date.parse(now) + 86_400_000);
  zone.mockReturnValue('America/New_York');
  await act(() => move('active'));
}

test('a shown first-day category row survives a return on a later day', async () => {
  const load = jest.fn<
    ReturnType<HealthObservationPageLoader>,
    Parameters<HealthObservationPageLoader>
  >(async (_cursor, filter) => ({
    records: filter?.category === 'blood_pressure' ? pressure(monthStart) : [],
    nextCursor: null,
  }));
  const move = phases();
  const view = await render(library(load));
  const chart = 'health-record-chart-blood_pressure';
  expect(screen.getByTestId(chart)).toBeTruthy();
  const reads = load.mock.calls.length;
  await returnNextDayElsewhere(move);
  await view.rerender(library(load));
  expect(screen.getByTestId(chart)).toBeTruthy();
  expect(
    screen.queryByTestId('health-record-category-empty-blood_pressure'),
  ).toBeNull();
  expect(load).toHaveBeenCalledTimes(reads);
});

test('a shown first-day detail row stays while an older page is appended after return', async () => {
  const move = phases();
  const cursor = { id: 'next', effectiveAt: monthStart };
  const load = jest
    .fn()
    .mockResolvedValueOnce({
      records: pressure(monthStart),
      nextCursor: cursor,
    })
    .mockResolvedValue({ records: [], nextCursor: null });
  await render(
    <HealthRecordsDetailScreen
      loadObservations={load}
      onBack={jest.fn()}
      onSelectionChange={jest.fn()}
      selection={{ category: 'blood_pressure', period: 'month' }}
    />,
  );
  expect(screen.getByTestId('health-record-row-0')).toBeTruthy();
  await returnNextDayElsewhere(move);
  expect(load).toHaveBeenCalledTimes(1);
  await fireEvent.press(screen.getByTestId('health-records-load-older'));
  expect(load.mock.calls[1]).toEqual([cursor, load.mock.calls[0]![1]]);
  expect(screen.getByTestId('health-record-row-0')).toBeTruthy();
});

test('a shown first-day dose stays while an older page is appended after return', async () => {
  const move = phases();
  const dose = importedDoseEvent('first-day', monthStart, 'taken');
  const page = { definitions: [], doseEvents: [dose], nextCursor: null };
  const load = jest
    .fn()
    .mockResolvedValue(page)
    .mockResolvedValueOnce({
      ...page,
      nextCursor: { id: dose.id, effectiveAt: monthStart },
    });
  await render(
    <HealthRecordsMedicationDetailScreen
      loadMedicationData={load}
      onBack={jest.fn()}
      onSelectionChange={jest.fn()}
      selection={{ category: 'medications', period: 'month' }}
    />,
  );
  const row = 'health-record-medication-row-0-status';
  await returnNextDayElsewhere(move);
  expect(load).toHaveBeenCalledTimes(1);
  const list = screen.getByTestId('health-records-detail-scroll');
  await fireEvent(list, 'onEndReached');
  expect(load.mock.calls[1]![0].fromInclusive).toBe(monthStart);
  expect(screen.getByTestId(row)).toBeTruthy();
});
