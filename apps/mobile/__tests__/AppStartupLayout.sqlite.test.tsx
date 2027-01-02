import '../test-support/startupSavedReportAppMocks';
import { screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { openLocalDietRepository } from '../src/diet/localDietRepository';
import { appointment } from '../src/nextVisitQuestions/testSupport/fixtures';
import { overviewWidgetChoices } from '../src/routes/overview/metricSelection';
import { startupArchive } from '../test-support/startupArchiveApp';
import {
  eatToday,
  forgetAll,
  recordEveryMetric,
  startupMealClock,
  startupMealFixture,
} from '../test-support/startupRecords';
import {
  displays,
  layoutValues,
  mockDisplay,
  reportDisplay,
  reportLayouts,
} from '../test-support/startupScreenLayout';

const mockFailed = async () => Promise.reject(new Error('Synthetic read'));
let mockReport: undefined | typeof mockFailed;
jest.mock(
  '../src/aiFeatures/integration/dailyReportOverviewEligibility',
  () => {
    const actual = jest.requireActual(
      '../src/aiFeatures/integration/dailyReportOverviewEligibility',
    );
    return {
      ...actual,
      readCurrentDailyOverviewEligibility: (...args: unknown[]) =>
        (mockReport ?? actual.readCurrentDailyOverviewEligibility)(...args),
    };
  },
);

jest.setTimeout(60_000);

const tile = (metric: string) => `overview-metric-tile-${metric}`;
const chart = (metric: string) => `overview-metric-chart-container-${metric}`;
const questions = 'overview-artifact-visit-questions';
const charted = ['bodyMass', 'steps', 'workouts', 'bloodPressure'];
const metrics = ['sleep', 'heartRate', ...charted];
const parts = [
  'overview-screen',
  'overview-recent-changes-section',
  'overview-artifact-daily-report',
  'overview-report-launchers',
  tile('possibilities'),
  tile('health-summary'),
  'overview-next-visit-panel',
  questions,
  'overview-metric-grid',
  ...metrics.map(tile),
  'overview-today-meals',
];
// Its answer comes from HealthKit after the first display.
const workoutRow = 'overview-metric-workoutHeartRate';

/** `widget error` fails the own read of each widget; `chart error` also fails
 * the saved charts, so only the first two metrics are offered. */
const states = {
  value: { absent: [], charts: charted },
  empty: { absent: [questions], charts: [] },
  'widget error': { absent: [], charts: charted },
  'chart error': { absent: charted.map(tile), charts: [] },
};
type State = keyof typeof states;
const cases = (['phone', 'rail'] as const).flatMap(display =>
  (Object.keys(states) as State[]).map(state => [display, state] as const),
);

const style = (id: string) =>
  StyleSheet.flatten(screen.getByTestId(id).props.style);

function expectPhoneLayout(shown: string[]) {
  for (const id of shown) {
    expect(style(id)).toMatchObject({ width: displays.phone.tile });
    expect(style(id).position).not.toBe('absolute');
  }
  expect(style('overview-report-launchers').flexDirection).toBe('column');
  expect(style('overview-next-visit-panel').flexDirection).not.toBe('row');
}

function expectRailLayout(shown: string[], visit: boolean) {
  const { tile: width } = displays.rail;
  expect(
    shown.map(style).map(({ position, start, top, width: own }) => ({
      position,
      start,
      top,
      width: own,
    })),
  ).toEqual(
    [
      [0, 0],
      [416.5, 0],
      [0, 326],
      [416.5, 436],
      [0, 632],
      [416.5, 752],
    ]
      .slice(0, shown.length)
      .map(([start, top]) => ({ position: 'absolute', start, top, width })),
  );
  expect(style('overview-report-launchers').flexDirection).toBe('row');
  if (visit)
    expect(style('overview-next-visit-panel').flexDirection).toBe('row');
}

test.each(cases)(
  'every widget keeps the layout of its first display: %s, %s',
  async (name, state) => {
    const display = displays[name];
    const { absent, charts } = states[state];
    const fails = state.endsWith('error');
    mockReport = fails ? mockFailed : undefined;
    const meals = jest.spyOn(openLocalDietRepository(), 'loadDay');
    if (fails) meals.mockImplementation(mockFailed);
    const restore = mockDisplay(display);
    const clock = startupMealClock();
    const app = await startupArchive({
      now: clock,
      widgets: overviewWidgetChoices,
      visits: state === 'empty' ? [] : [appointment],
      chartsFail: state === 'chart error',
      prepare: async database => {
        if (state === 'empty') return forgetAll(database);
        await eatToday(database, startupMealFixture(clock));
        await recordEveryMetric(database, clock);
      },
    });
    jest.useFakeTimers({ now: clock });
    try {
      const { view, pass } = await app.start(1000, 120, () =>
        reportDisplay(display),
      );
      const first = layoutValues(parts, workoutRow);
      expect(parts.filter(id => !first[id])).toEqual(absent);
      const shown = metrics.map(tile).filter(id => first[id]);
      if (name === 'phone') expectPhoneLayout(shown);
      else expectRailLayout(shown, state !== 'empty');

      // The measured sizes arrive, then every read ends.
      const measured = await reportLayouts(display);
      expect(measured).toEqual(
        expect.arrayContaining([...shown, ...charts.map(chart)]),
      );
      await pass(10_000);
      expect(layoutValues(parts, workoutRow)).toEqual(first);
      await view.unmount();
    } finally {
      await app.finish();
      restore();
      meals.mockRestore();
    }
  },
);
