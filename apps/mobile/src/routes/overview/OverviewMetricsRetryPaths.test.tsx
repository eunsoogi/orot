import '../testSupport/mockChartKit';
import '../../../test-support/mocks/unfocusedNavigator';
import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import { t } from '../../i18n';
import { StartupOverviewViewReceipts } from '../../appEntry/StartupOverviewViewReceipts';
import { OverviewMetrics } from './OverviewMetrics';
import { useOverviewMetrics } from './useOverviewMetrics';
import { useOverviewReread } from './useOverviewReread';

jest.mock('./useOverviewMetrics');
jest.mock('./useOverviewReread', () => {
  const actual = jest.requireActual('./useOverviewReread');
  return { useOverviewReread: jest.fn(actual.useOverviewReread) };
});
const mocked = jest.mocked(useOverviewMetrics);
const focus = jest
  .spyOn(AccessibilityInfo, 'sendAccessibilityEvent')
  .mockImplementation(() => undefined);
// Every tap of the section's shared re-read, from whichever button.
const reread = jest.fn();
const actualReread = jest.requireActual('./useOverviewReread')
  .useOverviewReread as typeof useOverviewReread;
jest.mocked(useOverviewReread).mockImplementation((state, retry) => {
  const shared = actualReread(state, retry);
  return { ...shared, reread: reread.mockImplementation(shared.reread) };
});

const sectionRetry = 'overview-metric-load-retry';
const rowRetry = 'overview-metric-workoutHeartRate-retry';
function read(state: 'loading' | 'failed' | 'ready', retry = jest.fn()) {
  // A ready read with no workout result leaves the workout row open.
  return {
    selection: ['heartRate'] as const,
    metrics: {},
    quantityTruncated: false,
    workoutRead: { status: 'reading' as const },
    state,
    retry,
    save: jest.fn(),
  };
}
const buttons = () => ({
  section: screen.queryByTestId(sectionRetry) !== null,
  row: screen.queryByTestId(rowRetry) !== null,
});

beforeEach(() => {
  jest.useFakeTimers();
  focus.mockClear();
  reread.mockClear();
});
afterEach(() => jest.useRealTimers());

test('the section re-read moves focus to the section heading', async () => {
  const retry = jest.fn();
  mocked.mockReturnValue(read('failed', retry));
  await render(<OverviewMetrics />);
  expect(buttons()).toEqual({ section: true, row: false });
  await fireEvent.press(screen.getByTestId(sectionRetry));
  expect(retry).toHaveBeenCalledTimes(1);
  expect(focus).toHaveBeenCalledTimes(1);
  const [target, event] = focus.mock.calls[0]!;
  expect(event).toBe('focus');
  // The Jest Text mock is a class instance; its children name the heading.
  expect(
    (target as unknown as { props: { children: unknown } }).props.children,
  ).toBe('내 건강 한눈에');
});

test('a section time-out shows only the section button and keeps the receipt open', async () => {
  const record = jest.fn(() => () => undefined);
  const sink = { record, selection: () => () => undefined };
  mocked.mockReturnValue(read('loading'));
  await render(
    <StartupOverviewViewReceipts.Provider value={sink}>
      <OverviewMetrics />
    </StartupOverviewViewReceipts.Provider>,
  );
  await act(async () => jest.advanceTimersByTime(10_000));
  expect(buttons()).toEqual({ section: true, row: false });
  // `receiptState` carries the open read past the display-only failure.
  expect(record).not.toHaveBeenCalledWith('workoutHeart', 'unavailable');
  expect(record).not.toHaveBeenCalledWith('ordinary', 'unavailable');
});

test('a transient workout failure uses the section action without a chart read', async () => {
  const retry = jest.fn();
  const workoutRetry = jest.fn(() => true);
  mocked.mockReturnValue({
    ...read('ready', retry),
    heart: {
      workout: { status: 'unavailable' },
      retire: jest.fn(),
      retryWorkout: jest.fn(),
    },
    workoutRead: { status: 'unavailable', retry: workoutRetry },
  });
  await render(<OverviewMetrics />);
  expect(buttons()).toEqual({ section: true, row: false });
  await fireEvent.press(screen.getByTestId(sectionRetry));
  expect(workoutRetry).toHaveBeenCalledTimes(1);
  expect(reread).not.toHaveBeenCalled();
  expect(retry).not.toHaveBeenCalled();
  expect(focus).toHaveBeenCalledTimes(1);
});

test('an ignored section tap keeps its button and moves no focus', async () => {
  mocked.mockReturnValue(read('failed'));
  await render(<OverviewMetrics />);
  // A re-read already running ignores the tap and reports so.
  reread.mockImplementation(() => false);
  await fireEvent.press(screen.getByTestId(sectionRetry));
  expect(reread).toHaveBeenCalledTimes(1);
  expect(buttons()).toEqual({ section: true, row: false });
  expect(focus).not.toHaveBeenCalled();
});

test('a section failure beside a workout value names the failure once per place', async () => {
  const workout = {
    status: 'available' as const,
    minimum: 100,
    mean: 123.8,
    maximum: 140,
    sampleCount: 3,
    firstSampleAtMs: 111,
    lastSampleAtMs: 222,
    fromInclusive: '2035-01-01T00:00:00.000Z',
    toExclusive: '2035-01-08T00:00:00.000Z',
    membershipRevision: 'v1:' + '0'.repeat(64),
  };
  mocked.mockReturnValue({
    ...read('failed'),
    workoutRead: { status: 'ready', value: workout },
    heart: { workout, retire: jest.fn() },
  });
  await render(<OverviewMetrics />);
  // The section alert alone says the section failed; the panel says it quietly.
  expect(screen.getAllByRole('alert')).toHaveLength(1);
  expect(screen.getAllByText(t('overview.metricError'))).toHaveLength(1);
  expect(screen.getByTestId('overview-metric-load-error')).toHaveTextContent(
    t('overview.metricError'),
  );
  const panel = within(screen.getByTestId('overview-heart-panel'));
  expect(panel.queryByText(t('chart.state.error'))).toBeNull();
  expect(screen.getAllByText('—')).toHaveLength(3);
});

test('a workout retry that settles with a refusal leaves no retry action', async () => {
  const workoutRetry = jest.fn(() => true);
  const snapshot = (transient: boolean, pending: boolean) => ({
    ...read('ready'),
    workoutRead: pending
      ? ({ status: 'reading' } as const)
      : ({
          status: 'unavailable',
          retry: transient ? workoutRetry : undefined,
        } as const),
    heart: {
      workout: { status: 'unavailable' as const },
      retire: jest.fn(),
      ...(transient ? { retryWorkout: jest.fn() } : {}),
    },
  });
  mocked.mockReturnValue(snapshot(true, false));
  const ui = await render(<OverviewMetrics />);
  expect(buttons()).toEqual({ section: true, row: false });
  await fireEvent.press(screen.getByTestId(sectionRetry));
  mocked.mockReturnValue(snapshot(true, true));
  await ui.rerender(<OverviewMetrics />);
  expect(buttons()).toEqual({ section: false, row: false });
  mocked.mockReturnValue(snapshot(false, false));
  await ui.rerender(<OverviewMetrics />);
  expect(screen.getByText('운동 기록에 접근할 수 없어요.')).toBeOnTheScreen();
  expect(buttons()).toEqual({ section: false, row: false });
});
