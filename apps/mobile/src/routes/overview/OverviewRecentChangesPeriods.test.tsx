import '../../../test-support/mocks/safeArea';
import { fireEvent, screen, within } from '@testing-library/react-native';
import { projectOverviewBloodPressure } from './overviewBloodPressure';
import {
  bloodPressureReport,
  syntheticPressure,
} from './testSupport/overviewBloodPressureFixture';
import { createComparedMetric } from './testSupport/overviewMetricLayoutFixtures';
import {
  mountRecentChanges,
  registerRecentChangesScene,
} from './testSupport/recentChangesFixture';

registerRecentChangesScene();

const weeklyDates = bloodPressureReport.days.slice(0, 14).map(day => day.date);
const weeklyComparison = {
  previousDates: weeklyDates.slice(0, 7),
  recentDates: weeklyDates.slice(7),
};
const values = {
  sleep: [420, 450],
  bodyMass: [68.2, 68.4],
  heartRate: [72, 69],
  steps: [4200, 4500],
  workouts: [32, 42],
} as const;
const weeklyMetric = (name: keyof typeof values, recentCoverage = 7) => {
  const metric = createComparedMetric(name, 7, recentCoverage);
  const [previous, recent] = values[name];
  return {
    ...metric,
    comparison: {
      ...metric.comparison!,
      ...weeklyComparison,
      previous,
      recent,
    },
  };
};
const steps = {
  ...weeklyMetric('steps'),
  sameTimeSteps: {
    previous: 2000,
    recent: 1010,
    previousDate: '2026-12-14',
    recentDate: '2026-12-15',
  },
};

test.each([false, true])(
  'same-clock remains the preview; detail opens the larger complete weekly cohort (pressure=%s)',
  async includePressure => {
    const bloodPressure = projectOverviewBloodPressure(
      bloodPressureReport,
      weeklyDates.flatMap((date, index) =>
        syntheticPressure(
          date + 'T08:00:00Z',
          index < 7 ? 120 : 124,
          index < 7 ? 80 : 82,
        ),
      ),
    ).projection!;
    const ordered = [
      'steps',
      'workouts',
      'sleep',
      'sleep',
      'bloodPressure',
      'bodyMass',
      'heartRate',
    ] as const;
    const host = await mountRecentChanges(
      {
        steps,
        sleep: weeklyMetric('sleep'),
        workouts: weeklyMetric('workouts'),
        bodyMass: weeklyMetric('bodyMass'),
        heartRate: weeklyMetric('heartRate'),
        ...(includePressure ? { bloodPressure } : {}),
      },
      ordered,
    );
    try {
      const preview = screen.getByTestId('overview-recent-change-steps');
      const previewText =
        '오늘, 어제 같은 시간까지와 비교해 990걸음 덜 걸었어요.';
      expect(preview).toHaveTextContent(previewText);
      await fireEvent.press(preview);
      const detail = within(
        screen.getByTestId('overview-recent-changes-detail'),
      );
      const cards = detail.getAllByTestId(/^overview-recent-change-card-/);
      expect(cards.map(card => card.props.testID)).toEqual(
        [
          'steps',
          'workouts',
          'sleep',
          ...(includePressure ? ['bloodPressure'] : []),
          'bodyMass',
          'heartRate',
        ].map(metric => 'overview-recent-change-card-' + metric),
      );
      expect(
        detail.getByTestId('overview-recent-change-sentence-steps'),
      ).toHaveTextContent(/^최근 7일/u);
      expect(detail.queryByText(previewText)).toBeNull();
      expect(screen.getByTestId('navigation-route-scroll')).toContainElement(
        cards.at(-1)!,
      );
      await host.back();
      expect(screen.getByTestId('overview-recent-change-steps')).toBe(preview);
      expect(preview).toHaveTextContent(previewText);
    } finally {
      await host.view.unmount();
    }
  },
);

test('same endpoints and partial coverage cannot pad the visible cohort', async () => {
  const heartRate = weeklyMetric('heartRate');
  const host = await mountRecentChanges(
    {
      steps,
      sleep: weeklyMetric('sleep'),
      workouts: weeklyMetric('workouts', 6),
      heartRate: {
        ...heartRate,
        comparison: {
          ...heartRate.comparison,
          recentDates: heartRate.comparison.recentDates.map((date, index) =>
            index === 1 ? heartRate.comparison.recentDates[0]! : date,
          ),
        },
      },
    },
    ['steps', 'sleep', 'workouts', 'heartRate'],
  );
  try {
    await host.open();
    const detail = within(screen.getByTestId('overview-recent-changes-detail'));
    expect(
      detail
        .getAllByTestId(/^overview-recent-change-card-/)
        .map(card => card.props.testID),
    ).toEqual([
      'overview-recent-change-card-steps',
      'overview-recent-change-card-sleep',
    ]);
  } finally {
    await host.view.unmount();
  }
});
