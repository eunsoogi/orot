import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import { StartupOverviewViewReceipts } from '../../appEntry/StartupOverviewViewReceipts';
import { OverviewMetrics } from './OverviewMetrics';
import { useOverviewMetrics } from './useOverviewMetrics';
import { useOverviewReread } from './useOverviewReread';

jest.mock('./useOverviewMetrics');
jest.mock('./useOverviewReread', () => {
  const actual = jest.requireActual('./useOverviewReread');
  return { useOverviewReread: jest.fn(actual.useOverviewReread) };
});
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: () => false,
}));
jest.mock('react-native-chart-kit/v2', () => ({
  ChartKitProvider: ({ children }: { children: React.ReactNode }) => children,
  LineChart: () => null,
  BarChart: () => null,
}));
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
});

test('the workout row button is the only button and goes through the shared re-read', async () => {
  const retry = jest.fn();
  mocked.mockReturnValue(read('ready', retry));
  await render(<OverviewMetrics />);
  expect(buttons()).toEqual({ section: false, row: false });
  await act(async () => jest.advanceTimersByTime(10_000));
  expect(buttons()).toEqual({ section: false, row: true });
  await fireEvent.press(screen.getByTestId(rowRetry));
  // One shared re-read, not the producer's retry behind the section's back.
  expect(reread).toHaveBeenCalledTimes(1);
  expect(retry).toHaveBeenCalledTimes(1);
  expect(buttons()).toEqual({ section: false, row: false });
  expect(focus).toHaveBeenCalledTimes(1);
});
