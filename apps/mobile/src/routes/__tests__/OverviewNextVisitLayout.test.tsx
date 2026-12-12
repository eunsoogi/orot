import { act, render, screen, within } from '@testing-library/react-native';
import { Dimensions, StyleSheet, View } from 'react-native';
import { NavigationContentFrameContext } from '../../navigation/navigationContentFrame';
import { appointment as syntheticVisit } from '../../nextVisitQuestions/testSupport/fixtures';
import { appointmentTimeLabel } from '../nextAppointment';
import { OverviewNextVisitCard } from '../OverviewNextVisitCard';

test.each([
  { width: 599, fontScale: 1, direction: undefined },
  { width: 669, fontScale: 1, direction: 'row' },
  { width: 669, fontScale: 2, direction: undefined },
])(
  'uses the Calendar title and lays out visit content at $width pt and scale $fontScale',
  async ({ width, fontScale, direction }) => {
    const appointment = {
      ...syntheticVisit,
      effectiveAt: '2035-06-02T00:00:00Z',
      clinicLabel: '합성 의원',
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
          onOpenSchedule={jest.fn()}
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
    const onOpenSchedule = jest.fn();
    await render(
      <OverviewNextVisitCard
        appointment={syntheticVisit}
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
  const onOpenSchedule = jest.fn();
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
        appointment={syntheticVisit}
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
