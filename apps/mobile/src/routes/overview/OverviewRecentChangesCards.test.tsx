import '../../../test-support/mocks/safeArea';
import { screen, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { appColors } from '../../layout/appColors';
import { appTypography } from '../../layout/appTypography';
import { projectOverviewBloodPressure } from './overviewBloodPressure';
import {
  bloodPressureReport,
  syntheticPressure,
} from './testSupport/overviewBloodPressureFixture';
import {
  createComparedMetric,
  createMetric,
} from './testSupport/overviewMetricLayoutFixtures';
import { overviewMetricStyles } from './overviewMetricStyles';
import {
  mountRecentChanges,
  registerRecentChangesScene,
  weeklySleep,
} from './testSupport/recentChangesFixture';

registerRecentChangesScene();

const detail = () =>
  within(screen.getByTestId('overview-recent-changes-detail'));
const evidence = 'overview-recent-change-evidence';

function expectCard(
  metric: string,
  title: string,
  copy: string,
  amounts: string[],
) {
  const card = detail().getByTestId('overview-recent-change-card-' + metric);
  const body = within(card);
  expect(card).toHaveStyle(overviewMetricStyles.metricWidgetShell);
  expect(card).toHaveStyle({ gap: overviewMetricStyles.card.gap });
  // The text stays a single announcement, separate from an optional source button.
  expect(card).not.toHaveProp('accessible', true);
  const spoken = body.getByRole('text', { name: title + '. ' + copy });
  expect(spoken).toHaveProp('accessible', true);
  expect(spoken).toHaveStyle(overviewMetricStyles.metricSummary);
  expect(body.queryAllByRole('text')).toEqual([spoken]);
  const heading = body.getByTestId('overview-recent-change-heading-' + metric);
  expect(heading).toHaveStyle(overviewMetricStyles.metricHeading);
  expect(within(heading).getByText(title)).toHaveStyle(
    overviewMetricStyles.widgetTitle,
  );
  expect(within(heading).queryByTestId(/-icon$/)).toBeNull();
  expect(heading.children).toHaveLength(1);
  const sentence = body.getByTestId(
    'overview-recent-change-sentence-' + metric,
  );
  expect(sentence).toHaveTextContent(copy);
  expect(sentence).toHaveStyle({
    ...appTypography.title3,
    color: appColors.text,
  });
  const emphasized = body.getAllByTestId(evidence);
  expect(emphasized).toHaveLength(amounts.length);
  emphasized.forEach((span, i) => {
    expect(span).toHaveTextContent(amounts[i]!);
    expect(StyleSheet.flatten(span.props.style).color).toBe(
      appColors.primaryText,
    );
  });
}

test('shows only distinct changes from the same complete period in widget order', async () => {
  const bodyMass = {
    ...createMetric('bodyMass'),
    comparison: { ...weeklySleep.comparison!, previous: 70, recent: 69.5 },
  };
  const heartRate = {
    ...createMetric('heartRate'),
    comparison: { ...weeklySleep.comparison!, previous: 74, recent: 67 },
  };
  const host = await mountRecentChanges(
    {
      sleep: weeklySleep,
      bodyMass,
      heartRate,
      walkingHeartRate: createComparedMetric('walkingHeartRate', 7, 6),
      steps: createComparedMetric('steps', 7, 7),
    },
    ['bodyMass', 'walkingHeartRate', 'sleep', 'sleep', 'heartRate', 'steps'],
  );
  const compact = screen.getByTestId('overview-recent-change-bodyMass');
  const style = StyleSheet.flatten(compact.props.style);
  await host.open();
  const cards = detail().getAllByTestId(/^overview-recent-change-card-/);
  expect(cards.map(card => card.props.testID)).toEqual([
    'overview-recent-change-card-bodyMass',
    'overview-recent-change-card-sleep',
    'overview-recent-change-card-heartRate',
    'overview-recent-change-card-steps',
  ]);
  expect(detail().getAllByRole('text')).toHaveLength(4);
  expect(
    detail().getByTestId('overview-recent-change-sentence-bodyMass'),
  ).toHaveStyle(style);
  expectCard(
    'bodyMass',
    '체중',
    '최근 7일, 하루 평균 체중이 0.5 kg 줄었어요.',
    ['0.5 kg'],
  );
  expectCard(
    'sleep',
    '수면',
    '최근 7일, 하루 평균 수면 시간이 30분 늘었어요.',
    ['30분'],
  );
  // The change itself is 7. Only that value and its unit get the accent.
  expectCard(
    'heartRate',
    '평균 심박수',
    '최근 7일, 하루 평균 심박수가 7 BPM 줄었어요.',
    ['7 BPM'],
  );
  await host.view.unmount();
});

test('today keeps its own sentence and never mixes with a weekly finding', async () => {
  const steps = {
    ...createMetric('steps'),
    sameTimeSteps: {
      previous: 2000,
      recent: 1010,
      previousDate: '2026-10-14',
      recentDate: '2026-10-15',
    },
  };
  const host = await mountRecentChanges({ steps, sleep: weeklySleep }, [
    'steps',
    'sleep',
  ]);
  await host.open();
  expect(detail().getAllByTestId(/^overview-recent-change-card-/)).toHaveLength(
    1,
  );
  expectCard(
    'steps',
    '걸음수',
    '오늘, 어제 같은 시간까지와 비교해 990걸음 덜 걸었어요.',
    ['990걸음'],
  );
  expect(detail().queryByText(/2026-|최근 7일/u)).toBeNull();
  expect(detail().queryByLabelText(/2026-|최근 7일/u)).toBeNull();
  await host.view.unmount();
});

test.each([
  [
    78,
    '수축기는 4 mmHg 높아지고 이완기는 2 mmHg 낮아졌어요.',
    ['4 mmHg', '2 mmHg'],
  ],
  [82, '수축기 4, 이완기 2 mmHg 높아졌어요.', ['4', '2 mmHg']],
] as const)(
  'both blood pressure changes keep their existing unit placement (diastolic %i)',
  async (diastolic, movement, amounts) => {
    const bloodPressure = projectOverviewBloodPressure(
      bloodPressureReport,
      bloodPressureReport.days
        .slice(0, 14)
        .flatMap(({ date }, i) =>
          syntheticPressure(
            date + 'T08:00:00Z',
            i < 7 ? 120 : 124,
            i < 7 ? 80 : diastolic,
          ),
        ),
    ).projection!;
    // The two complete weeks are in December. The October sleep result must stay out.
    const host = await mountRecentChanges(
      { bloodPressure, sleep: weeklySleep },
      ['bloodPressure', 'sleep'],
    );
    const sentence = '최근 7일, 하루 평균 혈압 ' + movement;
    expect(
      screen.getByTestId('overview-recent-change-bloodPressure'),
    ).toHaveTextContent(sentence);
    screen.getAllByTestId(evidence).forEach((span, i) => {
      expect(span).toHaveTextContent(amounts[i]!);
      expect(span).toHaveStyle({ color: appColors.primaryText });
    });
    await host.open();
    expect(detail().getAllByRole('text')).toHaveLength(1);
    expectCard('bloodPressure', '혈압', sentence, [...amounts]);
    await host.view.unmount();
  },
);
