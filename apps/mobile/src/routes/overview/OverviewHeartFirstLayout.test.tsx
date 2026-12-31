import { installNativeModule } from '../../../test-support/installNativeModule';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { OverviewHeartPanel } from './OverviewHeartPanel';
import type { WorkoutPeriodResult } from '../../healthkit/workoutPeriodNativeRead';

let mockFocused = true;
jest.mock('@react-navigation/native', () =>
  require('../../../test-support/navigationMock').navigationMock(
    () => mockFocused,
    true,
  ),
);
const feature = 'overview_heart_first_layout';
const layout = { nativeEvent: { lines: [{ width: 4, height: 8 }] } };
const metric = {
  metric: 'heartRate',
  unit: 'count/min',
  source: 'Synthetic source',
  latest: { date: '2035-01-14', value: 74.9 },
  measuredAt: null,
  timeZone: 'Asia/Seoul',
  days: [],
  comparison: null,
} as const;
const result: WorkoutPeriodResult = {
  status: 'available',
  minimum: 100,
  mean: 120,
  maximum: 140,
  sampleCount: 3,
  firstSampleAtMs: 111,
  lastSampleAtMs: 222,
  fromInclusive: '2035-01-01T00:00:00.000Z',
  toExclusive: '2035-01-08T00:00:00.000Z',
  membershipRevision: 'v1:' + '0'.repeat(64),
};
const panel = (ready: boolean, workout?: WorkoutPeriodResult) => (
  <OverviewHeartPanel
    width={304}
    workout={workout}
    state={ready ? 'ready' : 'loading'}
    metrics={ready ? { heartRate: metric } : {}}
  />
);

// Exercise fast settlement independently of wall-clock host speed.
beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

test.each([false, true])(
  'first valid focused text-layout is bounded, never inferred from available data (opt-in %s)',
  async enabled => {
    const beforePhase = AppState.currentState;

    AppState.currentState = 'active';
    mockFocused = true;
    const report = jest.fn();
    const restoreDiagnostics = installNativeModule('OrotProviderDiagnostics', {
      enabled,
      report,
    });
    const emitted = () =>
      report.mock.calls.filter(([kind]) => kind === feature);
    const initial = await render(panel(false));
    const workout = () =>
      screen.getByTestId('overview-workout-heart-rate-result');
    try {
      const pending = screen.getByTestId(
        'overview-widget-skeleton-workoutHeartRate',
        { includeHiddenElements: true },
      );
      await fireEvent(pending, 'textLayout', layout);
      expect(emitted()).toEqual([]);
      await initial.rerender(panel(true));
      const ordinary = () => screen.getByText('74 BPM');
      expect(ordinary()).toBeVisible();
      expect(emitted()).toEqual([]);
      const first = ordinary().props.onTextLayout;
      expect(typeof first).toBe(enabled ? 'function' : 'undefined');
      await fireEvent(ordinary(), 'textLayout', { nativeEvent: { lines: [] } });
      expect(emitted()).toEqual([]);
      await fireEvent(ordinary(), 'textLayout', layout);
      await fireEvent(ordinary(), 'textLayout', layout);
      AppState.currentState = 'background';
      await fireEvent(pending, 'textLayout', layout);
      AppState.currentState = 'active';
      await initial.rerender(panel(true, result));
      expect(await screen.findByText('120 BPM')).toBeVisible();
      expect(emitted()).toEqual(
        enabled ? [[feature, 'ordinary', 'laid_out']] : [],
      );
      AppState.currentState = 'background';
      await fireEvent(workout(), 'textLayout', layout);
      expect(emitted()).toEqual(
        enabled ? [[feature, 'ordinary', 'laid_out']] : [],
      );
      AppState.currentState = 'active';
      await fireEvent(workout(), 'textLayout', layout);
      await fireEvent(workout(), 'textLayout', layout);
      const pair = [
        [feature, 'ordinary', 'laid_out'],
        [feature, 'workout', 'laid_out'],
      ];
      expect(emitted()).toEqual(enabled ? pair : []);

      mockFocused = false;
      await initial.rerender(panel(true, result));
      first?.(layout);
      mockFocused = true;
      await initial.rerender(panel(true, result));
      first?.(layout);
      expect(emitted()).toEqual(enabled ? pair : []);
      await fireEvent(ordinary(), 'textLayout', layout);
      expect(emitted()).toEqual(enabled ? [...pair, pair[0]] : []);
    } finally {
      await initial.unmount();
      AppState.currentState = beforePhase;
      restoreDiagnostics();
      mockFocused = true;
    }
  },
);
