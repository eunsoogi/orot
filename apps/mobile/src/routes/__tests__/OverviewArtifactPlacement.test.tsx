import '../../../test-support/mocks/navigationLeaveRegistration';
import '../../../test-support/mocks/focusedNavigator';
import { StyleSheet, View } from 'react-native';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import OverviewRoute, { type OverviewRouteProps } from '../OverviewRoute';
import { useOverviewMetrics } from '../overview/useOverviewMetrics';
import {
  OverviewArtifactWidget,
  type OverviewArtifactIntent,
} from '../overview/OverviewArtifactWidget';
import { OverviewHealthPatternLauncher } from '../overview/OverviewHealthPatternLauncher';
import { appointment } from '../../agent/visitQuestions/testSupport/persistenceFixtures';

jest.mock('../OverviewPreparedVisits', () => ({
  OverviewPreparedVisits: () =>
    require('react').createElement(require('react-native').View, {
      testID: 'legacy-prepared-visit',
    }),
}));
jest.mock('../overview/useOverviewMetrics', () => ({
  useOverviewMetrics: jest.fn(),
}));
const mockMetrics = jest.mocked(useOverviewMetrics);
beforeEach(() => {
  mockMetrics.mockReturnValue({
    state: 'ready',
    selection: [],
    metrics: {},
    quantityTruncated: false,
    workoutRead: { status: 'reading' as const },
    retry: jest.fn(),
    save: jest.fn(),
  });
});

function stock(): OverviewRouteProps {
  return {
    appointment,
    appointmentState: 'ready',
    onOpenSchedule: jest.fn(),
    onEditMetricSelection: jest.fn(),
  };
}

function artwork(onCreate: jest.Mock): Partial<OverviewRouteProps> {
  const empty = (intent: OverviewArtifactIntent) => (
    <OverviewArtifactWidget
      intent={intent}
      state={{ status: 'empty' }}
      onCreate={onCreate}
    />
  );
  return {
    visitQuestionsTemplate: empty('visit-questions'),
    dailyReportTemplate: empty('daily-report'),
    diseasePossibilityWidget: empty('possibilities'),
    // The old summary slot hosts the Health Pattern Finder launcher.
    healthSummaryWidget: <OverviewHealthPatternLauncher onOpen={jest.fn()} />,
  };
}

function ordered(...ids: string[]) {
  const children = ids.map(id => {
    const child = screen.getByTestId(id);
    if (id !== 'overview-recent-changes-section') return child;
    // This section occupies its slot through exactly one protection surface.
    const surface = child.parent;
    if (!surface) throw Error('Recent Changes has no protection surface');
    expect(surface.children).toHaveLength(1);
    expect(surface.props.pointerEvents).not.toBe('none');
    return surface;
  });
  const parent = children[0]!.parent;
  expect(parent).toBeTruthy();
  for (const item of children) expect(item.parent).toBe(parent);
  const offsets = children.map(item => parent!.children.indexOf(item));
  expect(offsets).toEqual(offsets.map((_, index) => offsets[0]! + index));
}

test('places actual typed widgets in their exact sections', async () => {
  const create = jest.fn();
  const legacy = stock();
  const all = artwork(create);
  const view = await render(<OverviewRoute {...legacy} />);
  try {
    expect(screen.getByTestId('legacy-prepared-visit')).toBeVisible();
    expect(screen.queryByTestId('overview-disease-widget-slot')).toBeNull();
    await view.rerender(<OverviewRoute {...legacy} {...all} />);
    expect(screen.queryByTestId('overview-prepare-visit')).toBeNull();
    expect(screen.queryByTestId('legacy-prepared-visit')).toBeNull();
    expect(
      screen.getByTestId('overview-next-appointment-clinic'),
    ).toBeVisible();
    expect(
      within(screen.getByTestId('overview-next-visit-panel')).getByTestId(
        'overview-artifact-visit-questions',
      ),
    ).toBeVisible();
    ordered(
      'overview-recent-changes-section',
      'overview-analysis-section',
      'overview-next-visit-panel',
      'overview-health-overview-section',
    );
    ordered('overview-artifact-daily-report', 'overview-report-launchers');
    ordered(
      'overview-metric-tile-possibilities',
      'overview-metric-tile-health-summary',
    );
    const analysis = within(screen.getByTestId('overview-analysis-section'));
    expect(
      analysis.getByTestId('overview-artifact-possibilities'),
    ).toBeVisible();
    expect(
      analysis.getByTestId('overview-open-analysis-health-summary'),
    ).toBeVisible();
    expect(screen.queryByTestId('overview-artifact-health-summary')).toBeNull();
    const health = within(
      screen.getByTestId('overview-health-overview-section'),
    );
    expect(health.queryByTestId('overview-artifact-daily-report')).toBeNull();
    expect(
      health.queryByTestId('overview-open-analysis-health-summary'),
    ).toBeNull();
    expect(create).not.toHaveBeenCalled();
    for (const kind of ['visit-questions', 'daily-report', 'possibilities']) {
      await fireEvent.press(
        screen.getByTestId(`overview-artifact-${kind}-create`),
      );
      expect(create).toHaveBeenLastCalledWith(kind);
    }
    await view.rerender(
      <OverviewRoute
        {...legacy}
        dailyReportTemplate={all.dailyReportTemplate}
      />,
    );
    expect(screen.getByTestId('legacy-prepared-visit')).toBeVisible();
    ordered(
      'overview-recent-changes-section',
      'overview-analysis-section',
      'overview-next-visit-panel',
      'legacy-prepared-visit',
      'overview-health-overview-section',
    );
  } finally {
    await view.unmount();
  }
});

test('report launchers share width and stack for scaled type', async () => {
  const dimensions = jest.spyOn(require('react-native'), 'useWindowDimensions');
  const frame = { width: 1100, height: 820, scale: 3, fontScale: 1 };
  dimensions.mockReturnValue(frame);
  const p = stock();
  const create = jest.fn();
  const widgets = artwork(create);
  const view = await render(<OverviewRoute {...p} {...widgets} />);
  const surface = (id: string) =>
    StyleSheet.flatten(screen.getByTestId(id).props.style);
  const slot = 'overview-disease-widget-slot';
  const launchers = 'overview-report-launchers';
  try {
    expect(surface(slot).width).toBe('100%');
    expect(surface(slot)).toEqual(surface('overview-summary-widget-slot'));
    expect(surface(slot).borderRadius).toBeUndefined();
    expect(surface(slot).padding).toBeUndefined();
    expect(
      surface('overview-artifact-possibilities').borderWidth,
    ).toBeUndefined();
    await fireEvent(screen.getByTestId(launchers), 'layout', {
      nativeEvent: { layout: { width: 669, height: 200, x: 0, y: 0 } },
    });
    expect(surface(launchers).flexDirection).toBe('row');
    dimensions.mockReturnValue({ ...frame, fontScale: 1.5 });
    await view.rerender(<OverviewRoute {...p} {...widgets} />);
    expect(surface(launchers).flexDirection).toBe('column');
    dimensions.mockReturnValue(frame);
    await view.rerender(
      <OverviewRoute {...p} diseasePossibilityWidget={<View />} />,
    );
    expect(surface(slot).width).toBe('100%');
    expect(screen.queryByTestId('overview-summary-widget-slot')).toBeNull();
  } finally {
    await view.unmount();
    dimensions.mockRestore();
  }
});

test.each(['ready', 'failed'] as const)(
  'Analysis ignores legacy report visibility while preserving health widgets when charts are %s',
  async state => {
    const snapshot = mockMetrics.getMockImplementation()?.();
    if (!snapshot) throw Error('Overview test has no selection');
    mockMetrics.mockReturnValue({
      ...snapshot,
      state,
      selection: ['sleep'],
      widgets: ['health-summary', 'sleep'],
    });
    const p = stock();
    const widgets = artwork(jest.fn());
    const view = await render(<OverviewRoute {...p} {...widgets} />);
    try {
      expect(
        within(screen.getByTestId('overview-analysis-section')).getByTestId(
          'overview-metric-tile-health-summary',
        ),
      ).toBeVisible();
      expect(
        within(
          screen.getByTestId('overview-health-overview-section'),
        ).queryByTestId('overview-metric-tile-health-summary'),
      ).toBeNull();
      expect(
        within(screen.getByTestId('overview-metric-tile-sleep')).getByTestId(
          'overview-metric-sleep',
        ),
      ).toBeVisible();
      expect(
        within(screen.getByTestId('overview-analysis-section')).getByTestId(
          'overview-disease-widget-slot',
        ),
      ).toBeVisible();
      ordered(
        'overview-metric-tile-possibilities',
        'overview-metric-tile-health-summary',
      );
    } finally {
      await view.unmount();
    }
  },
);
