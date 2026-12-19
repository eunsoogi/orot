import { tallModalPresenter } from '../../layout/testSupport/firstShortModalGeometryFixture';
import { observeModalCompactAfterDetach } from '../../layout/testSupport/modalCompactOwnerFixture';
import '../../../test-support/mocks/safeArea';
import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { NavigationGeometryProvider } from '../../navigation/NavigationGeometryProvider';
import { mockMeasuredModalBody } from '../../layout/testSupport/measuredModalBodyFixture';
import { ScheduleMonthGrid } from '../ScheduleMonthGrid';
import { event } from '../testSupport/calendarLinkingTestFixtures';

const currentWindow = '10caf34c-cfb3-41bb-bb97-b8dcdf53b741';
const railReceipt = '262c5a3b-da68-432d-a0e6-819ccaaaccab';
const date = '2035-06-02';
const id = 'Synthetic calendar event';
const opener = `schedule-event-bar-${date}-${id}`;
const sheet = 'schedule-event-sheet';

async function mountCalendar(canSelect: boolean) {
  const selectEvent = jest.fn();
  await render(
    <NavigationGeometryProvider>
      <ScheduleMonthGrid
        days={[{ dateKey: date, dayNumber: 2, belongsToMonth: true }]}
        eventsForDay={() => [
          { event: event(id), rowKey: id, canSelect, isNextVisit: false },
        ]}
        todayDate={date}
        focusedDate={date}
        focusDate={jest.fn()}
        width={880}
        largeText={false}
        selectedEvent={null}
        selectionDisabled={false}
        selectEvent={selectEvent}
      />
    </NavigationGeometryProvider>,
  );
  return selectEvent;
}

test.each([
  ['unmeasured', 'pageSheet'],
  ['legacy', 'overFullScreen'],
  ['attached', 'overFullScreen'],
  ['explicitly-detached', 'pageSheet'],
  ['detached-tokenless', 'pageSheet'],
  ['reattached', 'overFullScreen'],
] as const)(
  'a real event press uses the authorized initial mode when %s',
  async (mode, expected) => {
    const selectEvent = await mountCalendar(false);
    const sensor = screen.getByTestId('navigation-window-geometry-sensor', {
      includeHiddenElements: true,
    });
    const measure = (nativeEvent: object) =>
      fireEvent(sensor, 'geometryChange', { nativeEvent });
    const detach = () => measure({ windowDetached: currentWindow });
    const geometry = {
      windowObservationID: mode === 'legacy' ? undefined : currentWindow,
      windowBounds: { x: 0, y: 0, width: 880, height: 760 },
      safeAreaInsets: { top: 34, right: 0, bottom: 16, left: 0 },
      reservedRegionsSupported: true,
      reservedRegions: [],
      hasHinge: true,
      navigationSide: 'right',
      navigationWidth: 48,
      navigationFrame: { x: 816, y: 42, width: 48, height: 670 },
      attachedRailReceipt: railReceipt,
    };

    if (mode !== 'unmeasured') await measure(geometry);
    if (
      mode === 'explicitly-detached' ||
      mode === 'detached-tokenless' ||
      mode === 'reattached'
    ) {
      await detach();
      if (mode === 'detached-tokenless')
        await measure({ ...geometry, windowObservationID: undefined });
      if (mode === 'reattached') await measure(geometry);
    }

    const displayedEvent = screen.getByTestId(opener);
    await fireEvent.press(displayedEvent);
    const opened = await screen.findByTestId(sheet);
    const initialStyle = opened.props.presentationStyle;
    expect(screen.getByTestId('schedule-event-detail-time')).toBeTruthy();
    if (mode === 'attached') await detach();
    const committedStyle = screen.getByTestId(sheet).props.presentationStyle;
    if (expected === 'overFullScreen') {
      expect(screen.queryByTestId('schedule-event-sheet-close')).toBeNull();
      await fireEvent(opened, 'requestClose');
    } else {
      await fireEvent.press(screen.getByTestId('schedule-event-sheet-close'));
    }
    expect(screen.queryByTestId(sheet)).toBeNull();
    expect(screen.getByTestId(opener)).toBe(displayedEvent);
    expect(selectEvent).not.toHaveBeenCalled();
    expect([initialStyle, committedStyle]).toEqual([expected, expected]);
  },
);

const candidateId = 'calendar-candidate-' + id;

async function openAfterPresenterRail(
  side: 'left' | 'right',
  canSelect: boolean,
) {
  const selectEvent = await mountCalendar(canSelect);
  const sensorID = 'navigation-window-geometry-sensor';
  const parent = screen.getByTestId(sensorID, { includeHiddenElements: true });
  const tall = tallModalPresenter(side);
  const geometry = {
    ...tall,
    windowObservationID: currentWindow,
    attachedRailReceipt: railReceipt,
    safeAreaInsets: { ...tall.safeAreaInsets, left: side === 'left' ? 84 : 0 },
    navigationFrame: { ...tall.navigationFrame, y: 120 },
  };
  await fireEvent(parent, 'geometryChange', { nativeEvent: geometry });
  const eventButton = screen.getByTestId(opener);
  await fireEvent.press(eventButton);
  const modal = await screen.findByTestId(sheet);
  expect(modal).toHaveProp('presentationStyle', 'overFullScreen');
  expect(modal).toHaveProp('allowSwipeDismissal', false);
  const earlyTop = Boolean(
    within(modal).queryByTestId('schedule-event-sheet-close'),
  );
  const modalSensor = within(modal).getByTestId(sensorID, {
    includeHiddenElements: true,
  });
  // The presenter first had a tall axis, but this window's modal gets its
  // first geometry after shrink. It has no history of a modal-owned rail.
  await fireEvent(modalSensor, 'geometryChange', {
    nativeEvent: {
      ...geometry,
      attachedRailReceipt: '262c5a3b-da68-432d-a0e6-819ccaaaccac',
      navigationFrame: { ...geometry.navigationFrame, height: 48 },
      reservedRegions: [
        {
          id: 'synthetic-native-lower-occlusion',
          kind: 'occlusion',
          frame: { x: 0, y: 330, width: 880, height: 430 },
          margins: { left: 0, right: 0, top: 0, bottom: 0 },
          isActive: true,
        },
      ],
    },
  });
  const body = within(modal).getByTestId('schedule-event-detail-time');
  expect(body).toBeVisible();
  expect(selectEvent).not.toHaveBeenCalled();
  return {
    modal,
    body,
    eventButton,
    selectEvent,
    earlyTop,
    modalSensor,
    windowID: geometry.windowObservationID,
  };
}

test.each(['left', 'right'] as const)(
  'first short %s agenda receipt keeps a usable X without requiring calendar selection',
  async side => {
    const native = mockMeasuredModalBody();
    try {
      const {
        modal,
        eventButton,
        selectEvent,
        earlyTop,
        modalSensor,
        windowID,
      } = await openAfterPresenterRail(side, false);
      expect(within(modal).queryByTestId(candidateId)).toBeNull();
      expect(within(modal).getAllByRole('header')).toHaveLength(1);
      const close = within(modal).getByTestId('schedule-event-sheet-close');
      expect(close).toBeEnabled();
      expect(
        within(modal).getByTestId('schedule-event-sheet-close-escape'),
      ).toHaveStyle({ bottom: 430 });
      const { compact, detachedTop } = await observeModalCompactAfterDetach(
        modalSensor,
        windowID,
        () => within(modal).queryByTestId('schedule-event-sheet-close'),
      );
      await fireEvent.press(compact);
      expect(screen.queryByTestId(sheet)).toBeNull();
      expect({ earlyTop, detachedTop }).toEqual({
        earlyTop: false,
        detachedTop: false,
      });
      expect(screen.getByTestId(opener)).toBe(eventButton);
      expect(selectEvent).not.toHaveBeenCalled();
    } finally {
      native.restore();
    }
  },
);

test.each(['select', 'escape'] as const)(
  'short agenda stale body coverage never overlays or replaces a valid %s action',
  async way => {
    const native = mockMeasuredModalBody();
    native.hold();
    try {
      const { modal, body, selectEvent } = await openAfterPresenterRail(
        'right',
        true,
      );
      const closeId = 'schedule-event-sheet-close';
      expect(within(modal).queryByTestId(closeId)).toBeNull();
      const select = within(modal).getByTestId(candidateId);
      expect(select).toBeEnabled();
      await act(() => native.release());
      const stale = within(modal).getByTestId(closeId).props.onPress;
      let clip = body.parent;
      while (clip && clip.type !== 'RCTScrollView') clip = clip.parent;
      if (!clip) throw new Error('Missing mounted calendar scroll host');
      const measured = clip.props.onLayout;
      await act(() => {
        native.resize(738);
        measured({
          nativeEvent: { layout: { x: 0, y: 34, width: 880, height: 710 } },
        });
        stale();
      });
      expect(screen.getByTestId(sheet)).toBeVisible();
      expect(within(modal).queryByTestId(closeId)).toBeNull();
      if (way === 'select') await fireEvent.press(select);
      else await fireEvent(body, 'accessibilityEscape');
      expect(selectEvent).toHaveBeenCalledTimes(way === 'select' ? 1 : 0);
      expect(screen.queryByTestId(sheet)).toBeNull();
    } finally {
      native.restore();
    }
  },
);
