import { render, screen, within } from '@testing-library/react-native';
import { StartupOverviewViewReceipts } from '../../appEntry/StartupOverviewViewReceipts';
import { OverviewMetrics } from './OverviewMetrics';
import { useOverviewMetrics } from './useOverviewMetrics';
import { projectOverviewBloodPressure } from './overviewBloodPressure';
import {
  bloodPressureReport,
  syntheticPressure as pressure,
} from './overviewBloodPressureFixture';
import { readOverviewBloodPressure } from './readOverviewBloodPressure';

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

const everyDay = Array.from({ length: 7 }, (_, index) =>
  pressure(`2026-12-${String(9 + index).padStart(2, '0')}T08:00:00Z`, 128, 82),
);
const ready = projectOverviewBloodPressure(bloodPressureReport, [
  ...everyDay.flat(),
  // Left out of the values, and never counted on the tile.
  ...pressure('2026-12-15T09:00:00Z', 170, 0, { only: 'systolic' }),
]).projection!;
const partial = projectOverviewBloodPressure(
  bloodPressureReport,
  pressure('2026-12-12T08:00:00Z', 128, 82),
).projection!;

function show(
  state: ReturnType<typeof useOverviewMetrics>['state'],
  bloodPressure?: typeof ready,
  extra: Partial<ReturnType<typeof useOverviewMetrics>> = {},
) {
  mocked.mockReturnValue({
    selection: ['sleep', 'bloodPressure'],
    metrics: bloodPressure ? { bloodPressure } : {},
    quantityTruncated: false,
    state,
    retry: jest.fn(),
    save: jest.fn(),
    ...extra,
  });
  return render(<OverviewMetrics />);
}

const tile = () => screen.getByTestId('overview-metric-bloodPressure');
const excludedNotice = /계산에서 뺐어요|건은/u;

test.each([
  ['ready', ready],
  ['partial dates', partial],
  ['refreshing', ready],
] as const)(
  '%s shows the latest pair without a visible timestamp',
  async (name, value) => {
    await show(name === 'refreshing' ? 'refreshing' : 'ready', value);
    expect(
      within(tile()).getByTestId('overview-blood-pressure-pair'),
    ).toHaveTextContent('128⁠/⁠82');
    expect(within(tile()).getByText('mmHg')).toBeTruthy();
    expect(
      within(tile()).queryByTestId('overview-blood-pressure-measured-at'),
    ).toBeNull();
    expect(tile()).not.toHaveTextContent(excludedNotice);
    expect(screen.queryByRole('alert')).toBeNull();
  },
);

test('loading reserves the one shared status line without a chart', async () => {
  await show('loading');
  // The shared line keeps its height before its delayed spinner and text.
  expect(
    within(tile()).getByTestId(
      'overview-metric-status-bloodPressure-message-reserved',
      { includeHiddenElements: true },
    ),
  ).toBeTruthy();
  expect(
    within(tile()).queryByTestId('overview-widget-skeleton-bloodPressure', {
      includeHiddenElements: true,
    }),
  ).toBeNull();
  expect(screen.queryByTestId('overview-blood-pressure-pair')).toBeNull();
  expect(
    within(tile()).queryByTestId('overview-metric-chart-bloodPressure'),
  ).toBeNull();
});

test.each([
  ['no records', {}, '최근 14일과 오늘에 기록이 없어요.'],
  [
    'only unpaired records',
    { bloodPressureEmpty: 'unpaired' as const },
    '함께 잰 수축기와 이완기 기록이 없어요. 한 항목만 있는 기록은 기록 탭에서 볼 수 있어요.',
  ],
  [
    'the read limit',
    { bloodPressureEmpty: 'truncated' as const },
    '기록이 많아 이 지표를 모두 확인하지 못했어요.',
  ],
])('empty with %s never invents a reading', async (_, extra, message) => {
  await show('ready', undefined, extra);
  expect(within(tile()).getAllByText(message)).toHaveLength(1);
  // One specific reason and no measurement chart. A confirmed empty read keeps the date frame.
  expect(tile()).not.toHaveTextContent(/표시할 기록이 없어요/u);
  expect(
    within(tile()).queryByTestId('overview-metric-chart-bloodPressure'),
  ).toBeNull();
  const withinTile = within(tile());
  const summary = withinTile.getByTestId(
    'overview-metric-summary-bloodPressure',
  );
  const frame = withinTile.queryByTestId(
    'overview-metric-empty-plot-bloodPressure',
  );
  expect(summary).not.toHaveTextContent(/\d/u);
  expect(withinTile.queryByTestId('overview-blood-pressure-pair')).toBeNull();
  if ('bloodPressureEmpty' in extra) {
    expect(frame).toBeNull();
    expect(summary).not.toHaveTextContent(/mmHg/u);
  } else {
    expect(
      within(summary).getByTestId('overview-metric-missing-bloodPressure'),
    ).toHaveTextContent('– mmHg');
    expect(frame).toBeTruthy();
    expect(
      withinTile.getByTestId('overview-metric-empty-axis-bloodPressure'),
    ).toHaveTextContent(/\d{1,2}\/\d{1,2}/u);
    const legend = within(
      withinTile.getByTestId('overview-pressure-chart-legend'),
    );
    for (const label of ['수축기', '이완기']) {
      expect(legend.getByText(label)).toBeTruthy();
    }
    expect(legend.queryByText('점선: 측정 공백')).toBeNull();
    expect(
      withinTile.queryByTestId('chart-range-bucket', {
        includeHiddenElements: true,
      }),
    ).toBeNull();
  }
  expect(tile()).not.toHaveTextContent(excludedNotice);
  expect(screen.queryByText('혈압 기록 가져오기')).toBeNull();
});

test('stale keeps the previous pair with the section notice', async () => {
  await show('stale', ready);
  expect(
    within(tile()).getByTestId('overview-blood-pressure-pair'),
  ).toHaveTextContent('128⁠/⁠82');
  expect(tile()).toHaveTextContent(/이전에 불러온 기록을 표시하고 있어요/u);
  expect(screen.getByRole('alert')).toHaveTextContent(
    '기록을 새로 불러오지 못해 이전 데이터를 표시하고 있어요.',
  );
});

test('error shows no value and the section error', async () => {
  await show('failed');
  expect(screen.queryByTestId('overview-blood-pressure-pair')).toBeNull();
  expect(tile()).toHaveTextContent(/기록을 불러오지 못했어요/u);
  expect(screen.getByRole('alert')).toHaveTextContent(
    '건강 기록을 불러오지 못했어요.',
  );
});

test('a read past the row limit reports truncation instead of a value', async () => {
  const rows = Array.from({ length: 5001 }, () => ({}));
  await expect(
    readOverviewBloodPressure(
      { execute: async () => ({ rows }) } as never,
      bloodPressureReport,
      bloodPressureReport.window,
    ),
  ).resolves.toEqual({ bloodPressureEmpty: 'truncated' });
});

test('truncated pressure alone is saved data for the startup receipt, not empty', async () => {
  const recorded: { group: string; state?: string }[] = [];
  mocked.mockReturnValue({
    selection: ['sleep', 'bloodPressure'],
    metrics: {},
    quantityTruncated: false,
    bloodPressureEmpty: 'truncated',
    state: 'ready',
    retry: jest.fn(),
    save: jest.fn(),
  });
  await render(
    <StartupOverviewViewReceipts.Provider
      value={{
        record: (group, state) => {
          recorded.push({ group, state });
          return () => undefined;
        },
        selection: () => () => undefined,
      }}
    >
      <OverviewMetrics />
    </StartupOverviewViewReceipts.Provider>,
  );
  expect(recorded).toContainEqual({ group: 'ordinary', state: 'ready' });
  expect(recorded).not.toContainEqual({
    group: 'ordinary',
    state: 'verified-empty',
  });
});
