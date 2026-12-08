import { render, screen } from '@testing-library/react-native';
import { Dimensions } from 'react-native';
import { formatDateTime } from '../../i18n';
import { overviewBloodPressureKo } from '../../i18n/overviewBloodPressureKo';
import { OverviewMetricCard } from './OverviewMetricCard';
import { projectOverviewBloodPressure } from './overviewBloodPressure';
import {
  bloodPressureReport,
  syntheticPressure as pressure,
} from './overviewBloodPressureFixture';

jest.mock('react-native-chart-kit/v2', () => ({
  ChartKitProvider: ({ children }: { children: React.ReactNode }) => children,
  LineChart: () => null,
  BarChart: () => null,
}));

const at = '2026-12-13T08:12:00Z';
const projection = (systolic: number, diastolic: number) =>
  projectOverviewBloodPressure(
    bloodPressureReport,
    pressure(at, systolic, diastolic),
  ).projection!;

afterEach(() => {
  Dimensions.set({
    window: { width: 390, height: 844, scale: 3, fontScale: 1 },
  });
});

test('reads the pair as words with its units, date and time (AC-W5)', async () => {
  await render(<OverviewMetricCard metric={projection(128, 82)} width={320} />);
  const label = screen.getByTestId('overview-metric-summary-bloodPressure')
    .props.accessibilityLabel as string;
  expect(label).toMatch(/^혈압\. .*12월 13일 마지막 측정\. /u);
  expect(label).toContain('수축기 128, 이완기 82 mmHg');
  expect(label).toMatch(/\d{2}:\d{2}\.$/u);
  expect(label).not.toContain('/');
  expect(
    screen.getByTestId('overview-blood-pressure-measured-at'),
  ).toHaveTextContent(`${formatDateTime(new Date(at))} 측정`);
});

test('keeps 180/110 on one line at the largest text in a 320pt tile (AC-W4)', async () => {
  Dimensions.set({
    window: { width: 320, height: 568, scale: 2, fontScale: 3.1 },
  });
  await render(
    <OverviewMetricCard metric={projection(180, 110)} width={320} />,
  );
  const pair = screen.getByTestId('overview-blood-pressure-pair');
  expect(pair).toHaveTextContent('180⁠/⁠110');
  // The pair never wraps or truncates: it may only scale down to fit.
  expect(pair.props).toMatchObject({
    numberOfLines: 1,
    adjustsFontSizeToFit: true,
    maxFontSizeMultiplier: 1.5,
  });
  expect(pair.props.ellipsizeMode).toBeUndefined();
  // Unit and time are separate texts that can wrap below.
  expect(screen.getByText('mmHg').props.numberOfLines).toBeUndefined();
  expect(
    screen.getByTestId('overview-blood-pressure-measured-at').props
      .numberOfLines,
  ).toBeUndefined();
});

test('every value looks the same apart from its digits (AC-H1)', async () => {
  const shapes = [];
  for (const [systolic, diastolic] of [
    [100, 60],
    [128, 82],
    [190, 125],
  ] as const) {
    const view = await render(
      <OverviewMetricCard
        metric={projection(systolic, diastolic)}
        width={320}
      />,
    );
    const tree = JSON.stringify(view.toJSON());
    expect(tree).not.toMatch(/#8a1c1c|#ffb4ab/iu);
    shapes.push(tree.replace(/\d+/gu, '#'));
    await view.unmount();
  }
  expect(new Set(shapes).size).toBe(1);
});

test('new copy states values only, with no judgement (AC-H2)', () => {
  const copy = Object.values(overviewBloodPressureKo).join('\n');
  for (const word of [
    '정상',
    '주의',
    '위험',
    '고혈압',
    '저혈압',
    '좋아',
    '나빠',
    '개선',
    '악화',
    '병원',
    '진단',
    '권장',
  ])
    expect(copy).not.toContain(word);
});
