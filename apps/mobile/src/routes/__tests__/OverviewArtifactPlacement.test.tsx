import { StyleSheet, View } from 'react-native';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import OverviewRoute, { type OverviewRouteProps } from '../OverviewRoute';
import { OverviewArtifactWidget } from '../overview/OverviewArtifactWidget';
import { appointment } from '../../agent/visitQuestions/testing/persistenceFixtures';

jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: () => true,
}));
jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: jest.fn(),
}));
jest.mock('../OverviewPreparedVisits', () => ({
  OverviewPreparedVisits: () =>
    require('react').createElement(require('react-native').View, {
      testID: 'legacy-prepared-visit',
    }),
}));
jest.mock('../overview/useOverviewMetrics', () => ({
  useOverviewMetrics: () => ({
    state: 'ready',
    selection: [],
    metrics: {},
    quantityTruncated: false,
    retry: jest.fn(),
  }),
}));

function stock(): OverviewRouteProps {
  return {
    appointment,
    appointmentState: 'ready',
    onRetryAppointments: jest.fn(),
    onPrepareVisit: jest.fn(),
    onOpenSchedule: jest.fn(),
    onEditMetricSelection: jest.fn(),
  };
}

function artwork(onCreate: jest.Mock): Partial<OverviewRouteProps> {
  const state = { status: 'empty' } as const;
  return {
    visitQuestionsTemplate: (
      <OverviewArtifactWidget
        intent="visit-questions"
        state={state}
        onCreate={onCreate}
      />
    ),
    dailyReportTemplate: (
      <OverviewArtifactWidget
        intent="daily-report"
        state={state}
        onCreate={onCreate}
      />
    ),
    diseasePossibilityWidget: (
      <OverviewArtifactWidget
        intent="possibilities"
        state={state}
        onCreate={onCreate}
      />
    ),
    healthSummaryWidget: (
      <OverviewArtifactWidget
        intent="health-summary"
        state={state}
        onCreate={onCreate}
      />
    ),
  };
}

function ordered(...ids: string[]) {
  const children = ids.map(id => screen.getByTestId(id));
  const parent = children[0]!.parent;
  expect(parent).toBeTruthy();
  for (const item of children) expect(item.parent).toBe(parent);
  const offsets = children.map(item => parent!.children.indexOf(item));
  expect(offsets).toEqual(offsets.map((_, index) => offsets[0]! + index));
}

test('places actual typed widgets in their exact sections and removes only the replaced Visit actions', async () => {
  const create = jest.fn();
  const legacy = stock();
  const all = artwork(create);
  const view = await render(<OverviewRoute {...legacy} />);
  try {
    expect(screen.getByTestId('overview-prepare-visit')).toBeEnabled();
    expect(screen.getByTestId('legacy-prepared-visit')).toBeVisible();
    expect(screen.queryByTestId('overview-health-artifact-grid')).toBeNull();
    await view.rerender(<OverviewRoute {...legacy} {...all} />);
    expect(screen.queryByTestId('overview-prepare-visit')).toBeNull();
    expect(screen.queryByTestId('legacy-prepared-visit')).toBeNull();
    expect(
      screen.getByTestId('overview-next-appointment-clinic'),
    ).toBeVisible();
    ordered(
      'overview-next-visit-panel',
      'overview-artifact-visit-questions',
      'overview-health-sections',
    );
    ordered(
      'overview-recent-changes-section',
      'overview-artifact-daily-report',
      'overview-health-overview-section',
    );
    ordered('overview-disease-widget-slot', 'overview-summary-widget-slot');
    const health = within(
      screen.getByTestId('overview-health-overview-section'),
    );
    expect(health.getByTestId('overview-artifact-possibilities')).toBeVisible();
    expect(
      health.getByTestId('overview-artifact-health-summary'),
    ).toBeVisible();
    expect(health.queryByTestId('overview-artifact-daily-report')).toBeNull();
    expect(create).not.toHaveBeenCalled();
    for (const kind of [
      'visit-questions',
      'daily-report',
      'possibilities',
      'health-summary',
    ]) {
      await fireEvent.press(
        screen.getByTestId(`overview-artifact-${kind}-create`),
      );
      expect(create).toHaveBeenLastCalledWith(kind);
    }
    expect(legacy.onPrepareVisit).not.toHaveBeenCalled();
    await view.rerender(
      <OverviewRoute
        {...legacy}
        dailyReportTemplate={all.dailyReportTemplate}
      />,
    );
    expect(screen.getByTestId('overview-prepare-visit')).toBeEnabled();
    expect(screen.getByTestId('legacy-prepared-visit')).toBeVisible();
    ordered(
      'overview-recent-changes-section',
      'overview-artifact-daily-report',
      'overview-health-overview-section',
    );
  } finally {
    await view.unmount();
  }
});

test('report columns use their measured aperture, not chart width or viewport, and stack at scaled type', async () => {
  const dimensions = jest.spyOn(require('react-native'), 'useWindowDimensions');
  const frame = { width: 1100, height: 820, scale: 3, fontScale: 1 };
  dimensions.mockReturnValue(frame);
  const p = stock();
  const create = jest.fn();
  const widgets = artwork(create);
  const view = await render(<OverviewRoute {...p} {...widgets} />);
  const measure = (grid: string, width: number) =>
    fireEvent(screen.getByTestId(grid), 'layout', {
      nativeEvent: { layout: { width, height: 500, x: 0, y: 0 } },
    });
  const widthOf = (slot: string) =>
    StyleSheet.flatten(screen.getByTestId(slot).props.style)?.width;
  const slot = 'overview-disease-widget-slot';
  const grid = 'overview-health-artifact-grid';
  try {
    await measure('overview-metric-grid', 1100);
    expect(widthOf(slot)).toBe('100%');
    await measure(grid, 380);
    expect(widthOf(slot)).toBe(380);
    await measure(grid, 900);
    expect(widthOf(slot)).toBe(443);
    expect(widthOf('overview-summary-widget-slot')).toBe(443);
    dimensions.mockReturnValue({ ...frame, fontScale: 1.5 });
    await view.rerender(<OverviewRoute {...p} {...widgets} />);
    expect(widthOf(slot)).toBe(900);
    dimensions.mockReturnValue(frame);
    await view.rerender(
      <OverviewRoute {...p} diseasePossibilityWidget={<View />} />,
    );
    expect(widthOf(slot)).toBe(900);
    expect(screen.queryByTestId('overview-summary-widget-slot')).toBeNull();
  } finally {
    await view.unmount();
    dimensions.mockRestore();
  }
});
