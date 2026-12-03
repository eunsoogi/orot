import { act, screen } from '@testing-library/react-native';

type SwipePoint = readonly [x: number, y?: number];

function touch(
  [previousPageX, previousPageY = 50]: SwipePoint,
  [currentPageX, currentPageY = 50]: SwipePoint,
  time: number,
) {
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
          previousPageY,
          currentPageY,
          previousTimeStamp: time - 1,
          currentTimeStamp: time,
        },
      ],
    },
  };
}

/** Drive one mounted row gesture through the supplied points before releasing. */
export async function dragReportSwipe(
  key: string,
  path: readonly SwipePoint[] = [[102], [85]],
) {
  const viewport = screen.getByTestId(`generated-report-swipe-${key}`);
  const start = touch([150], [150], 1);
  const early = touch([150], [132], 2);
  let previous: SwipePoint = [132];
  let end = early;
  await act(() => {
    viewport.props.onStartShouldSetResponderCapture(start);
    expect(viewport.props.onMoveShouldSetResponderCapture(early)).toBe(true);
    viewport.props.onResponderGrant(early);
    path.forEach((point, index) => {
      end = touch(previous, point, index + 3);
      viewport.props.onResponderMove(end);
      previous = point;
    });
  });
  return async (cancel = false) => {
    await act(() =>
      cancel
        ? viewport.props.onResponderTerminate(end)
        : viewport.props.onResponderRelease(end),
    );
  };
}
