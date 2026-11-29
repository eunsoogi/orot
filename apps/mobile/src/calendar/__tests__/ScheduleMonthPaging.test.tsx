import { act, fireEvent, render } from '@testing-library/react-native';
import { Animated } from 'react-native';
import { NavigationMotionContext } from '../../navigation/NavigationMotionContext';
import { CalendarMonthView } from '../CalendarMonthView';

function touch(pageX: number, pageY = 100) {
  const point = { identifier: 1, pageX, pageY };
  return {
    nativeEvent: { ...point, touches: [point], changedTouches: [point] },
  };
}

async function open(reduceMotion = false) {
  const view = await render(
    <NavigationMotionContext.Provider value={reduceMotion}>
      <CalendarMonthView
        flat
        appointmentsLoading={false}
        candidatesLoaded={false}
        events={[]}
        initialDate={new Date(2035, 11, 31)}
        linkedAppointment={null}
        onSelectEvent={jest.fn()}
        queryWindow={null}
        resultsMayBeIncomplete={false}
      />
    </NavigationMotionContext.Provider>,
  );
  await fireEvent(view.getByTestId('schedule-month-pager'), 'layout', {
    nativeEvent: { layout: { width: 360, height: 320, x: 0, y: 0 } },
  });
  return view;
}

afterEach(() => jest.restoreAllMocks());

it('follows each move and reveals the next month before committing exactly once', async () => {
  const translation = jest.spyOn(Animated.Value.prototype, 'setValue');
  let finish: Parameters<ReturnType<typeof Animated.timing>['start']>[0];
  const timing = jest.spyOn(Animated, 'timing').mockImplementation(() => ({
    start: callback => {
      finish = callback;
    },
    stop: jest.fn(),
    reset: jest.fn(),
  }));
  const view = await open();
  const month = view.getByTestId('calendar-month-title');
  const grid = view.getByTestId('calendar-date-grid');
  grid.props.onStartShouldSetResponderCapture(touch(200));
  await fireEvent(grid, 'responderGrant', touch(180));

  await fireEvent(grid, 'responderMove', touch(125));
  expect(translation).toHaveBeenLastCalledWith(-75);
  expect(
    view.getByTestId('schedule-adjacent-month', {
      includeHiddenElements: true,
    }),
  ).toBeTruthy();
  expect(month).toHaveTextContent('2035년 12월');
  expect(timing).not.toHaveBeenCalled();

  await fireEvent(grid, 'responderMove', touch(95, 190));
  // After the horizontal lock, vertical drift does not reset the page offset.
  expect(translation).toHaveBeenLastCalledWith(-105);
  await fireEvent(grid, 'responderRelease', touch(95, 190));
  expect(timing).toHaveBeenCalledTimes(1);
  expect(timing.mock.calls[0][1].toValue).toBe(-360);
  expect(month).toHaveTextContent('2035년 12월');
  await act(() => finish?.({ finished: true }));
  expect(month).toHaveTextContent('2036년 1월');
  expect(timing).toHaveBeenCalledTimes(1);
  expect(translation).toHaveBeenLastCalledWith(0);
});

it('snaps an incomplete swipe back without changing the selected month', async () => {
  const timing = jest.spyOn(Animated, 'timing');
  const view = await open();
  const grid = view.getByTestId('calendar-date-grid');
  grid.props.onStartShouldSetResponderCapture(touch(200));
  await fireEvent(grid, 'responderGrant', touch(220));
  await fireEvent(grid, 'responderRelease', touch(220));
  expect(timing.mock.calls.at(-1)?.[1].toValue).toEqual(0);
  expect(view.getByTestId('calendar-month-title')).toHaveTextContent(
    '2035년 12월',
  );
});

it('clears the adjacent preview when the held drag returns to its origin', async () => {
  const timing = jest.spyOn(Animated, 'timing');
  const view = await open();
  const grid = view.getByTestId('calendar-date-grid');
  grid.props.onStartShouldSetResponderCapture(touch(150));
  await fireEvent(grid, 'responderGrant', touch(115));
  await fireEvent(grid, 'responderMove', touch(150));
  await fireEvent(grid, 'responderRelease', touch(150));
  expect(
    view.queryByTestId('schedule-adjacent-month', {
      includeHiddenElements: true,
    }),
  ).toBeNull();
  expect(timing).not.toHaveBeenCalled();
});

it('pages right across the year boundary without a release animation in Reduce Motion', async () => {
  const timing = jest.spyOn(Animated, 'timing');
  const view = await open(true);
  const month = view.getByTestId('calendar-month-title');
  await fireEvent.press(view.getByTestId('calendar-next-month'));
  expect(month).toHaveTextContent('2036년 1월');
  const grid = view.getByTestId('calendar-date-grid');
  grid.props.onStartShouldSetResponderCapture(touch(100));
  await fireEvent(grid, 'responderGrant', touch(120));
  await fireEvent(grid, 'responderMove', touch(175));
  await fireEvent(grid, 'responderRelease', touch(175));
  expect(month).toHaveTextContent('2035년 12월');
  expect(timing).not.toHaveBeenCalled();
});
