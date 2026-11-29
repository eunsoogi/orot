import { act, fireEvent, render } from '@testing-library/react-native';
import { Dimensions, VirtualizedList } from 'react-native';
import CalendarLinkingScreen from '../CalendarLinkingScreen';
import { bridge, repository } from '../calendarLinkingTestFixtures';
import {
  schedulePinchAnchor,
  scheduleTodayKey,
  scheduleWeekHeight,
  scheduleWeekIndex,
  scheduleWeekOffset,
} from '../scheduleWeekLayout';

jest.mock('../scheduleAnchorCommit', () => ({
  ...jest.requireActual('../scheduleAnchorCommit'),
  nativeScheduleAnchorAvailable: () => true,
}));

jest.mock('../OrotScheduleAnchorCommitNativeComponent', () => {
  const { createElement } = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  return (props: { generation: number }) =>
    createElement(View, {
      ...props,
      testID: props.generation > 0 ? 'test-pinch-commit-marker' : undefined,
    });
});

test('the mounted Schedule keeps one existing anchor through consecutive native receipts without a JS scroll command', async () => {
  const view = await render(
    <CalendarLinkingScreen
      repository={repository(async () => [])}
      bridge={bridge()}
      continuousSchedule
      flatSchedulePresentation
    />,
  );
  const { width, height, fontScale } = Dimensions.get('window');
  const header = 96;
  await fireEvent(view.getByTestId('schedule-pinned-header'), 'layout', {
    nativeEvent: { layout: { x: 0, y: 0, width, height: header } },
  });
  const baseHeight = scheduleWeekHeight(0, fontScale);
  const caption = Math.ceil(44 * Math.max(1, fontScale));
  const offset = scheduleWeekOffset(
    scheduleWeekIndex(scheduleTodayKey()),
    baseHeight,
    caption,
  );
  const nativeScroll = (y: number) =>
    fireEvent.scroll(view.getByTestId('calendar-screen'), {
      nativeEvent: {
        contentOffset: { x: 0, y },
        contentSize: { width, height: 50_000_000 },
        layoutMeasurement: { width, height },
      },
    });
  await nativeScroll(offset);
  const frame = jest
    .spyOn(globalThis, 'requestAnimationFrame')
    .mockImplementation(() => 123);
  const scroll = jest.spyOn(VirtualizedList.prototype, 'scrollToOffset');
  const listRender = jest.spyOn(VirtualizedList.prototype, 'render');
  const gestures = () => view.getByTestId('schedule-week-viewport');
  const touch = (low: number, high: number) => {
    const touches = [
      { identifier: 1, pageY: low },
      { identifier: 2, pageY: high },
    ];
    return { nativeEvent: { touches, changedTouches: touches } };
  };
  try {
    const initial = touch(100, 200);
    expect(gestures().props.onStartShouldSetResponderCapture(initial)).toBe(
      true,
    );
    await fireEvent(gestures(), 'responderGrant', initial);
    await fireEvent(gestures(), 'responderMove', touch(76, 224));
    const callback = frame.mock.calls.at(-1)?.[0];
    expect(callback).toBeDefined();
    await act(() => callback?.(16));
    const marker = view.getAllByTestId('test-pinch-commit-marker');
    expect(marker).toHaveLength(1);
    const { generation, targetY, rowTop, rowHeight } = marker[0]!.props;
    const anchor = schedulePinchAnchor(
      offset + 150 - header,
      baseHeight,
      caption,
    );
    expect(view.getByTestId(`schedule-week-${anchor.index}`)).toBeTruthy();
    const effectiveHeight = scheduleWeekHeight(3, fontScale);
    expect(rowTop).toBe(
      header + scheduleWeekOffset(anchor.index, effectiveHeight, caption),
    );
    expect(rowHeight).toBeGreaterThanOrEqual(effectiveHeight);
    await act(() => {
      marker[0]!.props.onCommittedAnchor({
        nativeEvent: { generation, y: targetY },
      });
    });
    await nativeScroll(targetY);
    await fireEvent(gestures(), 'responderMove', touch(75.95, 224.05));
    await act(() => frame.mock.calls.at(-1)?.[0](32));
    const current = view.getAllByTestId('test-pinch-commit-marker');
    expect(current).toHaveLength(1);
    const second = current[0]!.props;
    expect(second.generation).toBe(generation + 1);
    expect(second.rowTop).toBeGreaterThan(rowTop);
    expect(second.rowHeight - rowHeight).toBeCloseTo(0.0875, 6);
    const latestRender = listRender.mock.contexts.at(-1) as InstanceType<
      typeof VirtualizedList
    >;
    expect(latestRender.props.getItemLayout?.(null, anchor.index)).toEqual({
      index: anchor.index,
      length: second.rowHeight,
      offset: second.rowTop,
    });
    expect(view.getByTestId(`schedule-week-${anchor.index}`)).toBeTruthy();
    await act(() => {
      second.onCommittedAnchor({ nativeEvent: { generation, y: targetY } });
      second.onCommittedAnchor({
        nativeEvent: { generation: second.generation, y: second.targetY },
      });
    });
    await nativeScroll(second.targetY);
    // Release consumes the newest packet without waiting for its queued display frame.
    await fireEvent(gestures(), 'responderMove', touch(62, 238));
    await fireEvent(gestures(), 'responderRelease');
    const final = view.getByTestId('test-pinch-commit-marker').props;
    expect(final.generation).toBe(second.generation + 1);
    expect(final.rowHeight).toBeGreaterThan(second.rowHeight);
    expect(view.getByTestId('calendar-screen').props.scrollEnabled).toBe(true);
    await act(() => {
      final.onCommittedAnchor({
        nativeEvent: { generation: final.generation, y: final.targetY },
      });
    });
    await nativeScroll(final.targetY);
    expect(scroll).not.toHaveBeenCalled();
  } finally {
    frame.mockRestore();
    scroll.mockRestore();
    listRender.mockRestore();
    await view.unmount();
  }
});
