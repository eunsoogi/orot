import { render, screen } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import { OverviewHeartPanel } from './OverviewHeartPanel';
import { createMetric } from './overviewMetricLayoutFixtures';

jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: () => false,
}));

test('busy readings never move focus away from the section heading', async () => {
  const focus = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent');
  const view = await render(
    <OverviewHeartPanel
      width={304}
      state="ready"
      metrics={{ heartRate: createMetric('heartRate') }}
      workout={{ status: 'unavailable' }}
      workoutTransient
      sectionError
    />,
  );
  expect(
    screen.queryByTestId('overview-metric-workoutHeartRate-retry'),
  ).toBeNull();
  expect(focus).not.toHaveBeenCalled();
  await view.unmount();
  focus.mockRestore();
});
