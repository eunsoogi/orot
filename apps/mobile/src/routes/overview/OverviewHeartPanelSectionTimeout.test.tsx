import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { StartupOverviewViewReceipts } from '../../appEntry/StartupOverviewViewReceipts';
import { t } from '../../i18n';
import { OverviewMetrics } from './OverviewMetrics';
import { useOverviewMetrics } from './useOverviewMetrics';

jest.mock('./useOverviewMetrics');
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

function read(state: 'loading' | 'ready' | 'failed') {
  return {
    selection: ['heartRate'] as const,
    metrics: {},
    ...(state === 'ready'
      ? {
          heart: {
            workout: { status: 'emptyVisible' as const },
            retire: jest.fn(),
          },
        }
      : {}),
    quantityTruncated: false,
    state,
    retry: jest.fn(),
    save: jest.fn(),
  };
}

const panel = () => within(screen.getByTestId('overview-heart-panel'));
const skeleton = () =>
  panel().queryByTestId('overview-widget-skeleton-heartRate', {
    includeHiddenElements: true,
  });
// A failed panel shows the panel error line; row errors never appear.
const failed = () => [
  ...panel().queryAllByText(t('chart.state.error')),
  ...panel().queryAllByText(t('overview.metricError')),
];
const record = jest.fn(() => () => undefined);
const workoutReceipts = () =>
  record.mock.calls
    .filter(([group]: unknown[]) => group === 'workoutHeart')
    .map(([, state]: unknown[]) => state);

async function renderSection() {
  return render(
    <StartupOverviewViewReceipts.Provider
      value={{ record, selection: () => () => undefined }}
    >
      <OverviewMetrics />
    </StartupOverviewViewReceipts.Provider>,
  );
}
const rerenderSection = (view: Awaited<ReturnType<typeof renderSection>>) =>
  act(async () =>
    view.rerender(
      <StartupOverviewViewReceipts.Provider
        value={{ record, selection: () => () => undefined }}
      >
        <OverviewMetrics />
      </StartupOverviewViewReceipts.Provider>,
    ),
  );

beforeEach(() => {
  jest.useFakeTimers();
  record.mockClear();
});
afterEach(() => jest.useRealTimers());

test('the heart panel shows the section time-out but its receipt keeps the read', async () => {
  mocked.mockReturnValue(read('loading'));
  const view = await renderSection();
  // Literal milliseconds: the section time-out is 10 000.
  await act(async () => jest.advanceTimersByTime(9_999));
  expect(skeleton()).toBeTruthy();
  expect(failed()).toHaveLength(0);

  await act(async () => jest.advanceTimersByTime(1));
  // The panel follows the displayed time-out: no row keeps loading, and
  // every failed row folds into one quiet panel line.
  expect(skeleton()).toBeNull();
  expect(failed()).toHaveLength(1);
  expect(panel().queryByTestId('overview-heart-subrows')).toBeNull();
  // The startup receipt follows the read, which is still open.
  expect(workoutReceipts()).not.toContain('unavailable');

  // The section re-read restarts the panel with it: nothing stays failed.
  await fireEvent.press(screen.getByTestId('overview-metric-load-retry'));
  expect(failed()).toHaveLength(0);
  expect(skeleton()).toBeTruthy();
  await act(async () => jest.advanceTimersByTime(9_999));
  expect(failed()).toHaveLength(0);
  await act(async () => jest.advanceTimersByTime(1));
  expect(skeleton()).toBeNull();
  expect(failed()).toHaveLength(1);
  expect(workoutReceipts()).not.toContain('unavailable');

  mocked.mockReturnValue(read('ready'));
  await rerenderSection(view);
  expect(workoutReceipts().at(-1)).toBe('verified-empty');
});

test('a real section read failure records the workout heart as unavailable', async () => {
  mocked.mockReturnValue(read('failed'));
  await renderSection();
  expect(workoutReceipts().at(-1)).toBe('unavailable');
});
