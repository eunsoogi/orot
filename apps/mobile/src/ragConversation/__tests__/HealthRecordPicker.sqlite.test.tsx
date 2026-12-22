import '../testSupport/mockDirectPhotoPorts';
import { act, fireEvent, screen } from '@testing-library/react-native';
import {
  healthObservation,
  importedDoseEvent,
} from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import {
  notifyLocalDataCleared,
  notifyLocalSourceDeleted,
} from '../../storage/localDataClearEvents';
import * as committed from '../../storage/committedScreenRead';
import {
  healthRecordPicker,
  pressurePair,
  type HealthRecordPickerFixture,
} from '../testSupport/healthRecordPickerHarness';
import { createHealthRecordBrowser } from '../healthRecordBrowser';
import { healthRecordChoiceLabel } from '../healthRecordChoiceRows';
import { maximumSelectedHealthRecords } from '../pinHealthRecords';
import { openSource } from '../testSupport/openConversationReferencePicker';

const mockProtection = jest.fn<Promise<boolean>, []>();
jest.mock('../conversationExecutionNative', () =>
  require('../../../test-support/conversationExecutionNativeMock').protectedExecutionMock(
    () => mockProtection,
    undefined,
    true,
  ),
);

const row = (id: string) => 'health-record-choice-health_observation:' + id;
const dates = {
  today: '2026-10-01T03:00:00.000Z',
  week: '2026-09-26T03:00:00.000Z',
  month: '2026-09-05T03:00:00.000Z',
  year: '2025-12-05T03:00:00.000Z',
  all: '2020-02-03T03:00:00.000Z',
};
const periods = Object.keys(dates) as (keyof typeof dates)[];
let fixture: HealthRecordPickerFixture;
let read: jest.SpyInstance;
beforeEach(async () => {
  // Only the calendar is fixed; every timer and database read stays real.
  jest.useFakeTimers({
    now: new Date('2026-10-01T04:00:00.000Z'),
    doNotFake: [
      'hrtime',
      'nextTick',
      'performance',
      'queueMicrotask',
      'requestAnimationFrame',
      'cancelAnimationFrame',
      'requestIdleCallback',
      'cancelIdleCallback',
      'setImmediate',
      'clearImmediate',
      'setInterval',
      'clearInterval',
      'setTimeout',
      'clearTimeout',
    ],
  });
  read = jest.spyOn(committed, 'readCommittedScreen');
  fixture = await healthRecordPicker(
    [
      ...periods.map(id => healthObservation(id, 'body_mass', dates[id])),
      ...pressurePair('reading', '2026-09-27T03:00:00Z'),
    ],
    mockProtection,
  );
  await fixture.repository.put(
    'dose_event',
    importedDoseEvent('dose', '2026-09-28T03:00:00Z', 'taken'),
  );
});
afterEach(async () => {
  await fixture.dispose();
  read.mockRestore();
  jest.useRealTimers();
});

const press = (id: string) => fireEvent.press(screen.getByTestId(id));
async function pickDate(edge: 'from' | 'to', date: string) {
  await press('health-record-range-' + edge);
  const anchor = screen.getByTestId('health-record-date-sheet-anchor', {
    includeHiddenElements: true,
  });
  await fireEvent(anchor, 'result', {
    nativeEvent: { id: anchor.props.request.id, date },
  });
}
const shown = () => periods.filter(id => screen.queryByTestId(row(id)));

test('each range lists only its own dates and names them', async () => {
  await openSource('건강 기록');
  await screen.findByTestId(row('week'));
  for (const [index, period] of periods.entries()) {
    await press('health-record-range-' + period);
    await screen.findByTestId(row(period));
    expect(shown()).toEqual(periods.slice(0, index + 1));
  }
  expect(screen.getByTestId('health-record-applied-range')).toHaveTextContent(
    '표시 기간: 전체 날짜',
  );
  await press('health-record-range-week');
  expect(screen.getByTestId('health-record-applied-range')).toHaveTextContent(
    '표시 기간: 2026년 9월 25일부터 2026년 10월 1일까지',
  );
  // A range is a filter: it never ticks, attaches or sends a record.
  await screen.findByTestId(row('week'));
  expect(screen.getByTestId(row('week'))).not.toBeChecked();
  expect(screen.getByTestId('conversation-health-attach')).toBeDisabled();
  expect(fixture.send).not.toHaveBeenCalled();
  expect(fixture.generate).not.toHaveBeenCalled();
});

test('custom dates include the end day and refuse a reversed range', async () => {
  await openSource('건강 기록');
  await press('health-record-range-custom');
  await pickDate('from', '2026-09-05');
  await pickDate('to', '2026-09-26');
  await screen.findByTestId(row('month'));
  expect(shown()).toEqual(['week', 'month']);

  read.mockClear();
  await pickDate('from', '2026-09-27');
  expect(screen.getByRole('alert')).toHaveTextContent(
    '시작일이 종료일보다 늦어요. 날짜를 다시 선택해 주세요.',
  );
  expect(shown()).toEqual([]);
  expect(screen.queryByTestId('health-record-applied-range')).toBeNull();
  expect(read).not.toHaveBeenCalled();
  await pickDate('to', '2026-09-27');
  await screen.findByTestId('health-record-choice-blood_pressure:reading');
});

test('a type narrows the list and keeps earlier ticks countable', async () => {
  await openSource('건강 기록');
  await screen.findByTestId('health-record-choice-dose_event:dose');
  // Two stored halves, one ticked row.
  await press('health-record-choice-blood_pressure:reading');
  expect(screen.getByText('1개 선택함')).toBeVisible();
  await press(row('today'));
  expect(screen.getByText('2개 선택함')).toBeVisible();
  await fireEvent.press(screen.getByRole('button', { name: '약 및 복용' }));
  await screen.findByTestId('health-record-choice-dose_event:dose');
  expect(shown()).toEqual([]);
  expect(screen.getByText('2개 선택함')).toBeVisible();
  // Ticks outside newly chosen dates cannot travel unnoticed.
  await press('health-record-range-today');
  expect(screen.getByText('1개 선택함')).toBeVisible();
});

test('an app switch or lock keeps rows and ticks and only refuses new reads', async () => {
  await openSource('건강 기록');
  await screen.findByTestId(row('today'));
  await press(row('today'));
  for (const phase of ['inactive', 'background', 'active'] as const) {
    await fixture.phase(phase);
    expect(shown()).toEqual(['today', 'week']);
    expect(screen.getByTestId(row('today'))).toBeChecked();
  }
  fixture.boundary.lock();
  await fixture.attach();
  expect(await screen.findByRole('alert')).toHaveTextContent(
    /기기 잠금을 확인하고 다시 시도/u,
  );
  expect(screen.getByTestId(row('today'))).toBeChecked();
  expect(screen.queryByTestId('conversation-health-selection')).toBeNull();
});

test('a page read under an earlier range is never shown', async () => {
  let release = () => {};
  const gate = new Promise<void>(resolve => (release = resolve));
  // The first page is read in full, but its answer arrives last.
  read.mockImplementationOnce(async (database, run) => {
    const page = await run(database);
    await gate;
    return page;
  });
  await openSource('건강 기록');
  await press('health-record-range-today');
  await screen.findByTestId(row('today'));
  await act(async () => release());
  expect(shown()).toEqual(['today']);
});

test('deleted rows leave the open list and its ticks', async () => {
  await openSource('건강 기록');
  await screen.findByTestId(row('today'));
  await press(row('today'));
  await press(row('week'));
  await act(async () => notifyLocalSourceDeleted('local', new Set(['week'])));
  expect(shown()).toEqual(['today']);
  expect(screen.getByText('1개 선택함')).toBeVisible();
});

test.each(['close', 'another session', 'data clear'] as const)(
  '%s discards the choice without staging it',
  async reason => {
    await openSource('건강 기록');
    await fireEvent.press(await screen.findByTestId(row('today')));
    if (reason === 'close') await press('conversation-health-close');
    await act(async () => {
      if (reason === 'another session') fixture.store.create();
      if (reason === 'data clear') notifyLocalDataCleared();
    });
    expect(screen.queryByTestId('conversation-health-window')).toBeNull();
    expect(screen.queryByTestId('conversation-health-selection')).toBeNull();
    expect(fixture.send).not.toHaveBeenCalled();
  },
);

test.each(['single records', 'paired readings', 'a mix'] as const)(
  'the limit admits 64 stored records of %s and never trims the next row',
  kind => {
    const browser = createHealthRecordBrowser(
      () => {},
      () => true,
    );
    const pairs = { 'single records': 0, 'paired readings': 32, 'a mix': 10 }[
      kind
    ];
    const singles = maximumSelectedHealthRecords - pairs * 2;
    const entry = (record: ReturnType<typeof healthObservation>) => ({
      kind: 'health_observation' as const,
      record,
    });
    const pair = (index: number) =>
      pressurePair('pair-' + index, dates.today).map(entry);
    const single = (index: number) => [
      entry(healthObservation('row-' + index, 'heart_rate', dates.today)),
    ];
    for (let index = 0; index < pairs; index++) browser.toggle(pair(index));
    for (let index = 0; index < singles; index++) browser.toggle(single(index));
    const { checked, notice } = browser.state();
    expect(notice).toBeUndefined();
    expect(checked.size).toBe(maximumSelectedHealthRecords);
    expect(healthRecordChoiceLabel([...checked.values()])).toBe(
      `건강 기록 ${pairs + singles}개`,
    );
    browser.toggle(kind === 'paired readings' ? pair(pairs) : single(singles));
    expect(browser.state().notice).toBe('limit');
    expect(browser.state().checked).toBe(checked);
  },
);
