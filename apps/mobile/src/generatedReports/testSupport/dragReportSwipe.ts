import { act, screen } from '@testing-library/react-native';

/** Exercise the real mounted row responder without manufacturing an enabled action. */
function touch(previousPageX: number, currentPageX: number, time: number) {
  return {
    nativeEvent: { touches: [{}] },
    touchHistory: {
      numberActiveTouches: 1,
      indexOfSingleActiveTouch: 0,
      mostRecentTimeStamp: time,
      touchBank: [
        {
          touchActive: true,
          startPageX: 150,
          startPageY: 50,
          previousPageX,
          currentPageX,
          previousPageY: 50,
          currentPageY: 50,
          previousTimeStamp: time - 1,
          currentTimeStamp: time,
        },
      ],
    },
  };
}

export async function dragReportSwipe(key: string, reverse = false) {
  const viewport = screen.getByTestId(`generated-report-swipe-${key}`);
  const start = touch(150, 150, 1);
  const early = touch(150, 132, 2);
  const move = touch(132, 102, 3);
  const end = touch(102, 85, 4);
  await act(() => {
    viewport.props.onStartShouldSetResponderCapture(start);
    expect(viewport.props.onMoveShouldSetResponderCapture(early)).toBe(true);
    viewport.props.onResponderGrant(early);
    viewport.props.onResponderMove(move);
    viewport.props.onResponderMove(end);
    if (reverse) viewport.props.onResponderMove(touch(85, 85.25, 5));
  });
  return async (cancel = false) => {
    await act(() =>
      cancel
        ? viewport.props.onResponderTerminate(end)
        : viewport.props.onResponderRelease(end),
    );
  };
}
