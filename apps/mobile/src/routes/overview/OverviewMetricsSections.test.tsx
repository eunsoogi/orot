import { render, screen, within } from '@testing-library/react-native';
import { StyleSheet, View } from 'react-native';
import { appColorPalettes } from '../../layout/appColors';
import { OverviewNextVisitCard } from '../OverviewNextVisitCard';
import { OverviewMetrics } from './OverviewMetrics';
import { useOverviewMetrics } from './useOverviewMetrics';

jest.mock('./useOverviewMetrics');
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: () => false,
}));

test('keeps compact section and grid spacing around cardless sleep and heart widgets', async () => {
  jest.mocked(useOverviewMetrics).mockReturnValue({
    selection: ['sleep', 'heartRate'],
    metrics: {},
    quantityTruncated: false,
    state: 'ready',
    retry: jest.fn(),
    save: jest.fn(),
  });
  await render(
    <View>
      <OverviewNextVisitCard
        appointment={null}
        appointmentState="ready"
        onOpenSchedule={jest.fn()}
      />
      <OverviewMetrics />
    </View>,
  );

  const overview = screen.getByTestId('overview-health-overview-section');
  const changes = screen.getByTestId('overview-recent-changes-section');
  const health = screen.getByTestId('overview-health-sections');
  expect(health.children.indexOf(changes)).toBeLessThan(
    health.children.indexOf(overview),
  );
  expect(within(overview).getByText('내 건강 한눈에')).toBeTruthy();
  const grid = within(overview).getByTestId('overview-metric-grid');
  const ambient = within(overview).getByTestId('overview-widget-ambient', {
    includeHiddenElements: true,
  });
  expect(StyleSheet.flatten(grid.props.style)).toMatchObject({
    columnGap: 14,
    rowGap: 16,
  });
  for (const id of ['overview-metric-sleep', 'overview-heart-panel']) {
    const card = StyleSheet.flatten(within(grid).getByTestId(id).props.style);
    expect(card.backgroundColor).toBeUndefined();
    expect(card.borderWidth).toBeUndefined();
    expect(card.padding).toBeUndefined();
    expect(card.gap).toBeGreaterThan(0);
    expect(card.opacity).toBeUndefined();
  }
  for (const palette of Object.values(appColorPalettes)) {
    expect(palette.overviewWidgetSurface).toBe(`${palette.surface}e8`);
  }
  expect(ambient.props.pointerEvents).toBe('none');
  expect(ambient.props.accessibilityElementsHidden).toBe(true);
  expect(within(changes).getByText('최근 달라진 점')).toBeTruthy();
  expect(
    within(changes).getByText('비교할 기록이 충분하지 않아요.'),
  ).toBeTruthy();
  expect(StyleSheet.flatten(overview.props.style).gap).toBe(12);
  expect(StyleSheet.flatten(changes.props.style).gap).toBe(4);
  expect(
    StyleSheet.flatten(
      screen.getByTestId('overview-health-sections').props.style,
    ).gap,
  ).toBe(16);
  const headingStyles = [
    'overview-health-overview-heading',
    'overview-recent-changes-heading',
  ].map(id => StyleSheet.flatten(screen.getByTestId(id).props.style));
  expect(headingStyles[0].minHeight).toBe(44);
  expect(headingStyles[1].minHeight).toBe(0);
  expect(headingStyles[1].flexWrap).toBe(headingStyles[0].flexWrap);
  const sectionHeadingColor = (id: string) =>
    StyleSheet.flatten(screen.getByTestId(id).props.style).color;
  expect(sectionHeadingColor('overview-next-visit-heading')).toEqual(
    sectionHeadingColor('overview-recent-changes'),
  );
});

test('reserves the shared status line only during first load, leaving later comparisons and the empty state intact', async () => {
  const data = {
    selection: ['sleep', 'heartRate'] as const,
    metrics: {},
    quantityTruncated: false,
    retry: jest.fn(),
    save: jest.fn(),
  };
  const mocked = jest.mocked(useOverviewMetrics);
  mocked.mockReturnValue({ ...data, state: 'loading' });
  const view = await render(<OverviewMetrics />);
  const skeleton = () =>
    screen.queryByTestId('overview-recent-changes-status-reserved', {
      includeHiddenElements: true,
    });
  expect(skeleton()).toBeTruthy();
  mocked.mockReturnValue({ ...data, state: 'refreshing' });
  await view.rerender(<OverviewMetrics />);
  expect(skeleton()).toBeNull();
  mocked.mockReturnValue({ ...data, state: 'ready' });
  await view.rerender(<OverviewMetrics />);
  expect(skeleton()).toBeNull();
  expect(screen.getByText('비교할 기록이 충분하지 않아요.')).toBeTruthy();
  mocked.mockReturnValue({ ...data, state: 'failed' });
  await view.rerender(<OverviewMetrics />);
  expect(skeleton()).toBeNull();
});
