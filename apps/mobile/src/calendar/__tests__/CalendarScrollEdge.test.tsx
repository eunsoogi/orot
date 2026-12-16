import { render } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import {
  NavigationContentFrameContext,
  type NavigationContentFrame,
} from '../../navigation/navigationContentFrame';
import { NavigationOcclusionContext } from '../../navigation/useNavigationContentInset';
import AppointmentsScreen from '../../appointments/AppointmentsScreen';
import CalendarLinkingScreen from '../CalendarLinkingScreen';
import { bridge, repository } from '../testSupport/calendarLinkingTestFixtures';
import { expectSharedPageHeading } from '../../layout/testSupport/pageHeadingTestSupport';

const frame: NavigationContentFrame = {
  windowFrame: { x: 0, y: 0, width: 951, height: 669 },
  viewportFrame: { x: 0, y: 0, width: 951, height: 669 },
  availableContentFrame: { x: 0, y: 0, width: 867, height: 635 },
  side: 'right',
  navigationFrame: null,
  reservedRegions: [],
};

it.each(['right', 'bottom'] as const)(
  'uses shared %s clearance once without a calendar-only viewport offset',
  async placement => {
    const overlap = placement === 'bottom' ? 60 : 0;
    const zero = { top: 0, left: 0, right: 0, bottom: 0 };
    const screen = await render(
      <NavigationContentFrameContext.Provider
        value={{ ...frame, side: placement }}
      >
        <NavigationOcclusionContext.Provider
          value={{
            placement,
            systemInsets: { ...zero, bottom: 34 },
            viewportInsets: { ...zero, bottom: 34 },
            scrollContentInsets: { ...zero, bottom: Math.max(overlap, 34) },
          }}
        >
          <CalendarLinkingScreen
            adaptiveScheduleLayout
            bridge={bridge()}
            repository={repository(async () => [])}
          />
        </NavigationOcclusionContext.Provider>
      </NavigationContentFrameContext.Provider>,
    );
    const scroll = screen.getByTestId('calendar-screen');
    expect(StyleSheet.flatten(scroll.props.style)?.marginRight).toBe(
      placement === 'right' ? -84 : undefined,
    );
    expect(
      StyleSheet.flatten(scroll.props.contentContainerStyle).paddingRight,
    ).toBe(placement === 'right' ? 104 : undefined);
    expect(
      StyleSheet.flatten(scroll.props.contentContainerStyle).paddingBottom,
    ).toBe(Math.max(overlap, 34) + 16);
    expect(
      StyleSheet.flatten(scroll.parent!.props.style).marginBottom,
    ).toBeUndefined();
  },
);

it('only lends the rail to the active full-route appointment owner', async () => {
  const store = repository(async () => []);
  const tree = (fullNavigationLane: boolean, active = true) => (
    <NavigationContentFrameContext.Provider value={frame}>
      <AppointmentsScreen
        repository={store}
        fullNavigationLane={fullNavigationLane}
        active={active}
      />
    </NavigationContentFrameContext.Provider>
  );
  const screen = await render(tree(false));
  const scroll = screen.getByTestId('appointments-scroll');
  expect(StyleSheet.flatten(scroll.props.style).marginRight).toBeUndefined();
  await screen.rerender(tree(true));
  expect(screen.getByTestId('appointments-scroll')).toBe(scroll);
  expect(StyleSheet.flatten(scroll.props.style).marginRight).toBe(-84);
  expect(
    StyleSheet.flatten(scroll.props.contentContainerStyle).paddingRight,
  ).toBe(104);
  expect(scroll.props.keyboardDismissMode).toBe('interactive');
  await screen.rerender(tree(true, false));
  expect(StyleSheet.flatten(scroll.props.style).marginRight).toBeUndefined();
});

it('does not add a vertical scroller when the Records hub owns it', async () => {
  const screen = await render(
    <NavigationContentFrameContext.Provider value={frame}>
      <CalendarLinkingScreen
        adaptiveScheduleLayout
        embeddedInHubScroll
        bridge={bridge()}
        repository={repository(async () => [])}
      />
    </NavigationContentFrameContext.Provider>,
  );
  expect(screen.queryByTestId('calendar-screen')).toBeNull();
  expect(screen.getByTestId('calendar-title')).toBeOnTheScreen();
  // The Schedule title uses the Settings page title; its position is unchanged.
  expectSharedPageHeading(screen.getByTestId('calendar-title'));
});

it.each(['right', 'bottom'] as const)(
  'keeps continuous Schedule full height on the %s while lending only indicator width',
  async placement => {
    const safeBottom = placement === 'right' ? 34 : 60;
    const zero = { top: 0, left: 0, right: 0, bottom: 0 };
    const screen = await render(
      <NavigationContentFrameContext.Provider
        value={{ ...frame, side: placement }}
      >
        <NavigationOcclusionContext.Provider
          value={{
            placement,
            systemInsets: { ...zero, bottom: 34 },
            viewportInsets: { ...zero, bottom: 34 },
            scrollContentInsets: { ...zero, bottom: safeBottom },
          }}
        >
          <CalendarLinkingScreen
            continuousSchedule
            flatSchedulePresentation
            bridge={bridge()}
            repository={repository(async () => [])}
          />
        </NavigationOcclusionContext.Provider>
      </NavigationContentFrameContext.Provider>,
    );
    const list = screen.getByTestId('calendar-screen');
    const pinned = screen.getByTestId('schedule-pinned-weekdays');
    const heading = screen.getByTestId('calendar-month-title');
    expect(screen.getAllByTestId('calendar-screen')).toHaveLength(1);
    expect(StyleSheet.flatten(heading.props.style).marginBottom).toBe(14);
    expect(StyleSheet.flatten(pinned.props.style).borderBottomWidth).toBe(
      StyleSheet.hairlineWidth,
    );
    expect(pinned.parent).not.toBe(list);
    expect(
      StyleSheet.flatten(
        screen.getByTestId('schedule-continuous-route').props.style,
      ).paddingBottom,
    ).toBe(0);

    const content = StyleSheet.flatten(list.props.contentContainerStyle);
    expect(content.paddingBottom).toBe(safeBottom + 16);
    expect(StyleSheet.flatten(list.props.style)?.marginRight).toBe(
      placement === 'right' ? -104 : undefined,
    );
    expect(content.paddingRight).toBe(placement === 'right' ? 104 : undefined);
    expect(list.props.scrollIndicatorInsets).toEqual(
      placement === 'right'
        ? { top: 0, right: 0, bottom: 34, left: 0 }
        : undefined,
    );
  },
);
