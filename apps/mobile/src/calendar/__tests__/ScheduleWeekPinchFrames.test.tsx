import { act, fireEvent, render } from '@testing-library/react-native';
import { Dimensions, VirtualizedList } from 'react-native';
import CalendarLinkingScreen from '../CalendarLinkingScreen';
import { bridge, repository } from '../testSupport/calendarLinkingTestFixtures';
import {
  schedulePinchAnchor,
  schedulePinchOffset,
  scheduleWeekHeight,
  scheduleWeekIndex,
  scheduleWeekOffset,
} from '../scheduleWeekLayout';

// Keep this suite exercising the non-Fabric fallback; the native receipt has
// its own mounted route case.
jest.mock('../scheduleAnchorCommit', () => ({
  ...jest.requireActual('../scheduleAnchorCommit'),
  nativeScheduleAnchorAvailable: () => false,
}));

const touch = (low: number, high: number) => {
  const touches = [
    { identifier: 1, pageY: low },
    { identifier: 2, pageY: high },
  ];
  return { nativeEvent: { touches, changedTouches: touches } };
};

test('coalesces vertical pinch packets and uses the newest anchored frame until lift or termination', async () => {
  const view = await render(
    <CalendarLinkingScreen
      repository={repository(async () => [])}
      bridge={bridge()}
      continuousSchedule
      flatSchedulePresentation
    />,
  );
  const headerHeight = 96;
  await fireEvent(view.getByTestId('schedule-pinned-header'), 'layout', {
    nativeEvent: { layout: { x: 0, y: 0, width: 390, height: headerHeight } },
  });
  const viewport = () => view.getByTestId('schedule-week-viewport');
  const list = () => view.getByTestId('calendar-screen');
  const [width, height, fontScale] = [
    Dimensions.get('window').width,
    Dimensions.get('window').height,
    Dimensions.get('window').fontScale,
  ];
  const nativeScroll = (y: number) =>
    fireEvent.scroll(list(), {
      nativeEvent: {
        contentOffset: { x: 0, y },
        contentSize: { width, height: 50_000_000 },
        layoutMeasurement: { width, height },
      },
    });
  const baseHeight = scheduleWeekHeight(0, fontScale);
  const caption = Math.ceil(44 * Math.max(1, fontScale));
  const baseOffset =
    scheduleWeekOffset(scheduleWeekIndex('2035-12-31'), baseHeight, caption) +
    47;
  await nativeScroll(baseOffset);
  const move = (low: number, high: number) =>
    fireEvent(viewport(), 'responderMove', touch(low, high));
  const grant = async () => {
    const start = touch(100, 200);
    expect(viewport().props.onStartShouldSetResponderCapture(start)).toBe(true);
    await fireEvent(viewport(), 'responderGrant', start);
  };
  const scroll = jest.spyOn(VirtualizedList.prototype, 'scrollToOffset');
  const frames = new Map<number, FrameRequestCallback>();
  let sequence = 0;
  const request = jest
    .spyOn(globalThis, 'requestAnimationFrame')
    .mockImplementation(callback => {
      frames.set(++sequence, callback);
      return sequence;
    });
  const cancel = jest
    .spyOn(globalThis, 'cancelAnimationFrame')
    .mockImplementation(id => {
      if (typeof id === 'number') frames.delete(id);
    });
  const tick = () =>
    act(async () => {
      const pending = [...frames];
      frames.clear();
      for (const [, callback] of pending) callback(16);
    });
  const anchor = schedulePinchAnchor(
    baseOffset + 150 - headerHeight,
    baseHeight,
    caption,
  );
  const expected = (span: number, midpoint: number) => ({
    animated: false,
    offset: schedulePinchOffset(
      anchor,
      scheduleWeekHeight(
        Math.max(0, Math.min(6, (span - 100) / 16)),
        fontScale,
      ),
      caption,
      midpoint - headerHeight,
    ),
  });
  try {
    await grant();
    expect(list().props.scrollEnabled).toBe(false);
    await move(90, 210);
    await move(79, 229);
    await move(67, 235);
    expect(scroll).not.toHaveBeenCalled();
    expect(frames.size).toBe(1);
    await tick();
    expect(scroll.mock.calls).toEqual([[expected(168, 151)]]);
    const month = () => view.getByTestId('calendar-month-title').props.children;
    const ownedMonth = month();
    await nativeScroll(
      scheduleWeekOffset(scheduleWeekIndex('2040-01-01'), baseHeight, caption),
    );
    expect(month()).toBe(ownedMonth);

    // Reverse while still holding both fingers; no end-of-gesture-only zoom.
    await move(80, 222);
    await move(91, 215);
    await tick();
    expect(scroll.mock.calls).toEqual([
      [expected(168, 151)],
      [expected(124, 153)],
    ]);

    await move(87, 223);
    await fireEvent(viewport(), 'responderRelease');
    expect(frames.size).toBe(0);
    expect(scroll).toHaveBeenLastCalledWith(expected(136, 155));
    expect(scroll).toHaveBeenCalledTimes(3);
    expect(list().props.scrollEnabled).toBe(true);

    await grant();
    await move(65, 240);
    expect(frames.size).toBe(1);
    await fireEvent(viewport(), 'responderTerminate');
    await tick();
    expect(scroll).toHaveBeenCalledTimes(3);
    expect(list().props.scrollEnabled).toBe(true);
    await nativeScroll(
      scheduleWeekOffset(
        scheduleWeekIndex('2042-01-05'),
        baseHeight + 32,
        caption,
      ),
    );
    expect(month()).not.toBe(ownedMonth);
  } finally {
    request.mockRestore();
    cancel.mockRestore();
    scroll.mockRestore();
  }
});
