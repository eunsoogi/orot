import { screen } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import type { WorkoutPeriodResult } from '../../../healthkit/workoutPeriodNativeRead';
import { t } from '../../../i18n';
import { OverviewHeartPanel } from '../OverviewHeartPanel';
import { createMetric } from '../overviewMetricLayoutFixtures';

/** Shared rendering and probes for the heart panel's row re-read tests. */
export const heartRate = createMetric('heartRate');
export const reload = 'overview-metric-workoutHeartRate-retry';
export const transientText = '운동 심박수 기록을 불러오지 못했어요.';
export const refusedText = '운동 기록에 접근할 수 없어요.';
export const focus = jest
  .spyOn(AccessibilityInfo, 'sendAccessibilityEvent')
  .mockImplementation(() => undefined);
export const unavailable: WorkoutPeriodResult = { status: 'unavailable' };
export const empty: WorkoutPeriodResult = { status: 'emptyVisible' };
export const value: WorkoutPeriodResult = {
  status: 'available',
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
// The Jest Text mock is a class instance; its children name the target.
export const focusedTitles = () =>
  focus.mock.calls.map(
    ([target]) =>
      (target as unknown as { props: { children: unknown } }).props.children,
  );
export const skeletonShown = () =>
  screen.queryByTestId('overview-widget-skeleton-workoutHeartRate', {
    includeHiddenElements: true,
  }) !== null;
export const quietLines = () => screen.queryAllByText(t('chart.state.error'));

export type Props = Partial<Parameters<typeof OverviewHeartPanel>[0]>;
export const panel = (props: Props) => (
  <OverviewHeartPanel
    width={304}
    state="ready"
    metrics={{}}
    onRetry={() => true}
    {...props}
  />
);
