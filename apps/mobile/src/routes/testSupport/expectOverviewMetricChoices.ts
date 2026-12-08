import { screen } from '@testing-library/react-native';

/** Distinguish offered choices from the selected preference before Save. */
export function expectOverviewMetricChoices(selected: readonly string[]) {
  const unselected = [
    'sleep',
    'heartRate',
    'bodyMass',
    'steps',
    'workouts',
    // Offered after workouts and never enabled automatically.
    'bloodPressure',
  ].filter(metric => !selected.includes(metric));
  const orderedIds = (checked: boolean) =>
    screen
      .queryAllByRole('checkbox', { checked })
      .map(choice => choice.props.testID)
      .filter(
        id =>
          !['possibilities', 'health-summary'].some(kind => id.endsWith(kind)),
      );
  const ids = (metrics: readonly string[]) =>
    metrics.map(metric => 'overview-metric-selection-' + metric);
  expect([...orderedIds(true), ...orderedIds(false)]).toHaveLength(
    selected.length + unselected.length,
  );
  expect(orderedIds(true)).toEqual(ids(selected));
  expect(orderedIds(false)).toEqual(ids(unselected));
}
