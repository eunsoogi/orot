import '../../../test-support/mocks/safeArea';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { ScheduleEventSheet } from '../ScheduleEventSheet';
import { NavigationGeometryProvider } from '../../navigation/NavigationGeometryProvider';
import { modalGeometry } from '../../layout/testSupport/fullScreenPhotoRailFixture';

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
    windowObservationID: 'f781484f-6915-48ee-8cfb-d21e52f9a24d',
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
    navigationSide: undefined,
    navigationFrame: undefined,
    attachedRailReceipt: undefined,
    safeAreaInsets: { ...geometry.safeAreaInsets, top: 48 },
  });
  expect(screen.queryByTestId('schedule-event-sheet-close-surface')).toBeNull();
  expect(screen.queryByTestId('schedule-event-sheet-close')).toBeNull();
  await fireEvent(screen.getByTestId('schedule-event-sheet'), 'requestClose');
  expect(close).toHaveBeenCalledTimes(2);
  await measure({
    ...modalGeometry('compact'),
    windowObservationID: geometry.windowObservationID,
  });
  expect(screen.getAllByTestId('schedule-event-sheet-close')).toHaveLength(1);
  await fireEvent.press(screen.getByTestId('schedule-event-sheet-close'));
  expect(close).toHaveBeenCalledTimes(3);
});

test('fullscreen agenda keeps its title in the scroll body and direct Close when no top aperture is measured', async () => {
  const close = jest.fn();
  const stage = (open: boolean) => (
    <NavigationGeometryProvider>
      {open ? (
        <ScheduleEventSheet
          date="2035-06-04"
          items={[]}
          isSelected={() => false}
          draftActive={false}
          selectionDisabled={false}
          close={close}
          open={jest.fn()}
          select={jest.fn()}
        />
      ) : null}
    </NavigationGeometryProvider>
  );
  const view = await render(stage(false));
  const sensor = 'navigation-window-geometry-sensor';
  const measure = (
    node: ReturnType<typeof screen.getByTestId>,
    nativeEvent: object,
  ) => fireEvent(node, 'geometryChange', { nativeEvent });
  await measure(
    screen.getByTestId(sensor, { includeHiddenElements: true }),
    modalGeometry('right'),
  );
  await view.rerender(stage(true));
  const sheet = screen.getByTestId('schedule-event-sheet');
  expect(sheet).toHaveProp('presentationStyle', 'overFullScreen');
  const previewSensor = within(sheet).getByTestId(sensor, {
    includeHiddenElements: true,
  });
  await measure(previewSensor, modalGeometry('compact'));
  const body = within(sheet).getByTestId('measured-modal-action-body');
  expect(within(body).getByRole('header')).toBeVisible();
  expect(within(sheet).getAllByRole('header')).toHaveLength(1);
  expect(
    within(sheet).queryByTestId('floating-modal-action-overlay'),
  ).toBeNull();
  const dock = within(sheet).getByTestId('modal-direct-bottom-dock');
  expect(within(body).queryByTestId('schedule-event-sheet-close')).toBeNull();
  await fireEvent.press(within(dock).getByTestId('schedule-event-sheet-close'));
  expect(close).toHaveBeenCalledTimes(1);

  await measure(previewSensor, modalGeometry('right'));
  expect(within(sheet).queryByTestId('modal-direct-bottom-dock')).toBeNull();
  expect(within(sheet).getAllByRole('header')).toHaveLength(1);
  expect(
    within(sheet).getByTestId('schedule-event-sheet-close-surface'),
  ).toHaveProp('layoutMode', 'right');
});
