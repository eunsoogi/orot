import '../../../test-support/mocks/safeArea';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { ScheduleEventSheet } from '../ScheduleEventSheet';

test('a measured schedule preview keeps one accessible close on a proven axis and restores the ordinary phone dismissal', async () => {
  const close = jest.fn();
  await render(
    <ScheduleEventSheet
      date="2035-06-04"
      items={[]}
      isSelected={() => false}
      draftActive={false}
      selectionDisabled={false}
      close={close}
      open={jest.fn()}
      select={jest.fn()}
    />,
  );
  const sensor = screen.getByTestId('navigation-window-geometry-sensor', {
    includeHiddenElements: true,
  });
  const measure = (nativeEvent: object) =>
    fireEvent(sensor, 'geometryChange', { nativeEvent });
  const receipt = '788359e3-eaaa-44b6-adf2-343a921ea408';
  const geometry = {
    windowBounds: { x: 0, y: 0, width: 880, height: 760 },
    safeAreaInsets: { top: 34, right: 0, bottom: 16, left: 0 },
    reservedRegionsSupported: true,
    reservedRegions: [],
    navigationSide: 'right',
    navigationFrame: { x: 816, y: 42, width: 48, height: 670 },
    attachedRailReceipt: receipt,
  };
  const closeRail = () =>
    screen.getByTestId('schedule-event-sheet-close-surface');
  await measure({ ...geometry, hasHinge: true });
  expect(closeRail()).toHaveProp('layoutMode', 'right');
  const owner = closeRail().props.railActionOwner;
  await measure({
    ...geometry,
    hingeObservationPending: true,
    attachedRailReceipt: undefined,
  });
  expect(closeRail()).toHaveProp('railActionOwner', owner);
  await fireEvent.press(screen.getByTestId('schedule-event-sheet-close'));
  expect(close).toHaveBeenCalledTimes(1);
  expect(screen.getAllByTestId('schedule-event-sheet-close')).toHaveLength(1);
  await measure({
    ...geometry,
    hingeObservationPending: true,
    safeAreaInsets: { ...geometry.safeAreaInsets, top: 48 },
  });
  expect(screen.queryByTestId('schedule-event-sheet-close-surface')).toBeNull();
  await fireEvent.press(screen.getByTestId('schedule-event-sheet-close'));
  expect(close).toHaveBeenCalledTimes(2);
});
