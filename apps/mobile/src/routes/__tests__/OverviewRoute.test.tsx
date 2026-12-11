import { OverviewNextVisitCard } from '../OverviewNextVisitCard';
import { NavigationContentFrameContext } from '../../navigation/navigationContentFrame';
import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { savedOverviewQuestions } from '../../../test-helpers/overviewFixtures';
import OverviewRoute, { type OverviewRouteProps } from '../OverviewRoute';
import { Dimensions, StyleSheet, View } from 'react-native';
import { appointmentTimeLabel } from '../nextAppointment';
import { NavigationRouteScrollView } from '../../navigation/NavigationRouteScrollView';
import { NavigationOcclusionContext } from '../../navigation/useNavigationContentInset';
jest.mock('@react-navigation/native', () => ({
  NavigationContext: require('react').createContext(null),
  useIsFocused: () => true,
}));
jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: jest.fn(),
}));
jest.mock('../../layout/AppSymbol', () => ({
  AppSymbol: ({ name }: { name: string }) =>
    require('react').createElement(require('react-native').View, {
      testID: `symbol-${name}`,
    }),
}));
function props(
  overrides: Partial<OverviewRouteProps> = {},
): OverviewRouteProps {
  return {
    appointment: {
      id: 'next-visit',
      effectiveAt: '2035-06-02T00:00:00Z',
      recordedAt: '2026-10-20T09:00:00Z',
      ingestedAt: '2026-10-20T09:00:00Z',
      provenance: { origin: 'user_reported', sourceRecordIds: [] },
      reviewState: { status: 'unreviewed' },
      status: 'scheduled',
      clinicLabel: '합성 의원',
    },
    appointmentState: 'ready',
    loadSavedVisitQuestions: async id =>
      savedOverviewQuestions(id, ['진료 전 확인할 합성 질문']),
    onOpenSchedule: jest.fn(),
    onEditMetricSelection: jest.fn(),
    ...overrides,
  };
}
test('keeps one home end gutter beyond the navigation overlap', async () => {
  await render(
    <NavigationOcclusionContext.Provider
      value={{
        placement: 'bottom',
        systemInsets: { top: 0, right: 0, bottom: 34, left: 0 },
        viewportInsets: { top: 0, right: 0, bottom: 0, left: 0 },
        scrollContentInsets: { top: 0, right: 0, bottom: 52, left: 0 },
      }}
    >
      <NavigationRouteScrollView>
        <OverviewRoute {...props()} />
      </NavigationRouteScrollView>
    </NavigationOcclusionContext.Provider>,
  );
  const scroll = StyleSheet.flatten(
    screen.getByTestId('navigation-route-scroll').props.contentContainerStyle,
  );
  const page = StyleSheet.flatten(
    screen.getByTestId('overview-screen').props.style,
  );
  expect(scroll.paddingBottom + (page.paddingBottom ?? 0)).toBe(68);
});
test('shows the next visit without a preparation shortcut', async () => {
  const input = props();
  await render(<OverviewRoute {...input} />);
  expect(screen.queryByText('저장한 질문 1개')).toBeNull();
  expect(screen.queryByTestId('home-ongoing-symptoms')).toBeNull();
  expect(screen.queryByTestId('overview-recent-records-panel')).toBeNull();
  expect(screen.queryByTestId('home-new-recording')).toBeNull();
  expect(screen.queryByTestId('home-open-symptoms')).toBeNull();
});
test('does not eagerly read question text or counts on Overview', async () => {
  const loadSavedVisitQuestions = jest.fn();
  await render(<OverviewRoute {...props({ loadSavedVisitQuestions })} />);
  expect(loadSavedVisitQuestions).not.toHaveBeenCalled();
  expect(screen.queryByTestId('overview-preparation-pending')).toBeNull();
});

test('keeps the confirmed visit visible during a refresh and failure', async () => {
  const input = props();
  const route = await render(<OverviewRoute {...input} />);
  expect(screen.queryByText('저장한 질문 1개')).toBeNull();

  await route.rerender(<OverviewRoute {...input} appointmentState="loading" />);
  expect(screen.getByTestId('overview-appointment-loading')).toBeTruthy();
  expect(screen.getByTestId('overview-next-appointment-clinic')).toBeTruthy();

  await route.rerender(<OverviewRoute {...input} appointmentState="failed" />);
  expect(screen.getByTestId('overview-next-appointment-clinic')).toBeTruthy();
  const nextVisit = within(screen.getByTestId('overview-next-visit-panel'));
  expect(nextVisit.getByRole('alert')).toBeVisible();
  expect(nextVisit.queryByRole('button', { name: '다시 시도' })).toBeNull();
});

test.each([
  { width: 320, fontScale: 2, titleDirection: 'column' },
  { width: 466, fontScale: 3.2, titleDirection: 'column' },
  { width: 920, fontScale: 3.2, titleDirection: 'column' },
  { width: 920, fontScale: 1, titleDirection: 'row' },
])(
  'keeps visit metadata and the action in the section at width $width and scale $fontScale',
  async ({ width, fontScale, titleDirection }) => {
    const initialWindow = Dimensions.get('window');
    const initialScreen = Dimensions.get('screen');
    const window = { ...initialWindow, width, fontScale };
    const input = props();
    if (!input.appointment) throw new Error('Missing synthetic visit');
    const appointment = {
      ...input.appointment,
      clinicLabel:
        '합성 대학병원 심장내과 장기 추적 진료와 검사 결과 상담을 위한 통합 외래 진료센터',
    };
    try {
      await act(async () => Dimensions.set({ window, screen: window }));
      await render(
        <View style={{ width }}>
          <OverviewRoute {...input} appointment={appointment} />
        </View>,
      );
      const card = within(screen.getByTestId('overview-next-appointment'));
      expect(card.getByTestId('overview-next-visit-heading')).toHaveTextContent(
        '다음 진료',
      );
      const titleRow = card.getByTestId('overview-next-visit-title-row');
      expect(StyleSheet.flatten(titleRow.props.style).flexDirection).toBe(
        titleDirection,
      );
      const title = within(titleRow);
      expect(title.queryByTestId('overview-next-visit-countdown')).toBeNull();
      const clinic = title.getByTestId('overview-next-appointment-clinic');
      const timeRow = within(card.getByTestId('overview-next-visit-time-row'));
      expect(timeRow.getByTestId('symbol-calendar')).toBeTruthy();
      const time = timeRow.getByTestId('overview-next-visit-time');
      expect(
        StyleSheet.flatten(
          screen.getByTestId('overview-next-visit-panel').props.style,
        )?.backgroundColor,
      ).toBeUndefined();
      expect(clinic).toHaveTextContent(appointment.clinicLabel);
      expect(clinic.props.numberOfLines).toBeUndefined();
      const stackingTitle = titleDirection === 'column';
      expect(StyleSheet.flatten(clinic.props.style).width).toBe(
        stackingTitle ? '100%' : undefined,
      );
      expect(clinic.props.maxFontSizeMultiplier).toBeUndefined();
      expect(clinic.props.allowFontScaling).not.toBe(false);
      expect(StyleSheet.flatten(clinic.props.style).fontSize).toBe(28);
      expect(time.props.maxFontSizeMultiplier).toBeUndefined();
      expect(time).toHaveTextContent(appointmentTimeLabel(appointment));
      expect(time.props.numberOfLines).toBeUndefined();
      expect(StyleSheet.flatten(clinic.props.style).fontSize).toBeGreaterThan(
        StyleSheet.flatten(time.props.style).fontSize,
      );
      expect(screen.queryByText(/ · 현지 시간 /)).toBeNull();
      expect(input.onOpenSchedule).not.toHaveBeenCalled();
    } finally {
      await act(async () =>
        Dimensions.set({ window: initialWindow, screen: initialScreen }),
      );
    }
  },
);

test('keeps the empty section actionable without stale visit metadata', async () => {
  const input = props({ appointment: null });
  await render(<OverviewRoute {...input} />);
  const card = within(screen.getByTestId('overview-next-visit-panel'));
  expect(card.getByText('다음 진료')).toBeVisible();
  expect(card.queryByTestId('overview-next-visit-countdown')).toBeNull();
  expect(card.queryByTestId('overview-next-visit-time')).toBeNull();
  expect(card.queryByTestId('overview-prepare-visit')).toBeNull();
  const schedule = card.getByRole('link', { name: '일정 보기' });
  await fireEvent.press(schedule);
  expect(input.onOpenSchedule).toHaveBeenCalledTimes(1);
});

test.each([
  { width: 599, fontScale: 1, direction: undefined },
  { width: 669, fontScale: 1, direction: 'row' },
  { width: 669, fontScale: 2, direction: undefined },
])(
  'uses the Calendar title and lays out visit content at $width pt and scale $fontScale',
  async ({ width, fontScale, direction }) => {
    const input = props();
    if (!input.appointment) throw new Error('Missing synthetic visit');
    const appointment = {
      ...input.appointment,
      calendarEventIdentifier: 'confirmed-calendar-event',
      calendarEventSnapshot: {
        title: '검사 결과 외래',
        timeZoneIdentifier: 'Asia/Seoul',
        isAllDay: false,
        occurrenceDate: null,
        isDetached: false,
        recurrenceRules: [],
      },
      endsAt: '2035-06-02T01:00:00Z',
    };
    const dimensions = jest.spyOn(Dimensions, 'get');
    const window = Dimensions.get('window');
    dimensions.mockReturnValue({ ...window, fontScale, width: width + 90 });
    try {
      await render(
        <OverviewNextVisitCard
          appointment={appointment}
          appointmentState="ready"
          onOpenSchedule={input.onOpenSchedule}
        >
          <View testID="visit-questions-fixture" />
        </OverviewNextVisitCard>,
      );
      const panel = screen.getByTestId('overview-next-visit-panel');
      await act(async () =>
        panel.props.onLayout({ nativeEvent: { layout: { width } } }),
      );
      const section = within(screen.getByTestId('overview-next-visit-panel'));
      const questions = section.getByTestId('visit-questions-fixture');
      expect(questions).toBeVisible();
      if (direction === 'row') {
        const visit = section.getByTestId('overview-next-appointment');
        expect(visit).toHaveStyle({ flex: 1, minWidth: 0 });
        expect(questions.parent).toHaveStyle({ flex: 1, minWidth: 0 });
      }
      expect(
        section.getByTestId('overview-next-appointment-clinic'),
      ).toHaveTextContent('검사 결과 외래');
      expect(section.queryByText('합성 의원')).toBeNull();
      expect(section.getByTestId('overview-next-visit-time')).toHaveTextContent(
        appointmentTimeLabel(appointment),
      );
      expect(
        StyleSheet.flatten(
          screen.getByTestId('overview-next-visit-panel').props.style,
        ).flexDirection,
      ).toBe(direction);
    } finally {
      dimensions.mockRestore();
    }
  },
);

test('stacks Visit on the first folded window render before its next onLayout', async () => {
  const initialWindow = Dimensions.get('window');
  const initialScreen = Dimensions.get('screen');
  const resize = async (width: number) => {
    const window = { ...initialWindow, fontScale: 1, width };
    await act(async () => Dimensions.set({ window, screen: window }));
  };
  const direction = () =>
    StyleSheet.flatten(
      screen.getByTestId('overview-next-visit-panel').props.style,
    ).flexDirection;
  const measure = async (width: number) => {
    const panel = screen.getByTestId('overview-next-visit-panel');
    await act(async () =>
      panel.props.onLayout({ nativeEvent: { layout: { width } } }),
    );
  };

  try {
    await resize(780);
    const { appointment, onOpenSchedule } = props();
    await render(
      <OverviewNextVisitCard
        appointment={appointment}
        appointmentState="ready"
        onOpenSchedule={onOpenSchedule}
      >
        <View testID="visit-questions-fixture" />
      </OverviewNextVisitCard>,
    );
    expect(direction()).toBeUndefined();
    await measure(669);
    expect(direction()).toBe('row');

    await resize(402);
    expect(direction()).toBeUndefined();
    await measure(362);
    expect(direction()).toBeUndefined();

    await resize(780);
    expect(direction()).toBeUndefined();
    await measure(669);
    expect(direction()).toBe('row');
  } finally {
    await act(async () =>
      Dimensions.set({ window: initialWindow, screen: initialScreen }),
    );
  }
});

test('stacks Visit when the host lane contracts before the window or child layout', async () => {
  const dimensions = jest.spyOn(Dimensions, 'get');
  const window = { ...Dimensions.get('window'), width: 780, fontScale: 1 };
  dimensions.mockReturnValue(window);
  const frame = (width: number) => ({ x: 0, y: 0, width, height: 800 });
  const { appointment, onOpenSchedule } = props();
  const visit = (laneWidth: number) => (
    <NavigationContentFrameContext.Provider
      value={{
        windowFrame: frame(780),
        viewportFrame: frame(laneWidth),
        reservedRegions: [],
        side: 'bottom',
        navigationFrame: null,
        availableContentFrame: frame(laneWidth),
      }}
    >
      <OverviewNextVisitCard
        appointment={appointment}
        appointmentState="ready"
        onOpenSchedule={onOpenSchedule}
      >
        <View testID="visit-questions-fixture" />
      </OverviewNextVisitCard>
    </NavigationContentFrameContext.Provider>
  );
  const panel = () => screen.getByTestId('overview-next-visit-panel');
  const direction = () => StyleSheet.flatten(panel().props.style).flexDirection;

  try {
    const view = await render(visit(689));
    expect(direction()).toBeUndefined();
    await act(async () =>
      panel().props.onLayout({ nativeEvent: { layout: { width: 669 } } }),
    );
    expect(direction()).toBe('row');
    await view.rerender(visit(382));
    expect(direction()).toBeUndefined();
    await act(async () =>
      panel().props.onLayout({ nativeEvent: { layout: { width: 362 } } }),
    );
    expect(direction()).toBeUndefined();
    await view.rerender(visit(689));
    expect(direction()).toBeUndefined();
  } finally {
    dimensions.mockRestore();
  }
});
