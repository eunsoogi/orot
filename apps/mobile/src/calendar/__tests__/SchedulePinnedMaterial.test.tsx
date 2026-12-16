import { fireEvent, render } from '@testing-library/react-native';
import { StyleSheet, VirtualizedList } from 'react-native';
import {
  NavigationContentFrameContext,
  type NavigationContentFrame,
} from '../../navigation/navigationContentFrame';
import CalendarLinkingScreen from '../CalendarLinkingScreen';
import { bridge, repository } from '../testSupport/calendarLinkingTestFixtures';

test('keeps one positioned calendar beneath a measured native blur and crisp pinned header', async () => {
  const view = await render(
    <CalendarLinkingScreen
      heading="일정"
      repository={repository(async () => [])}
      bridge={bridge()}
      continuousSchedule
      flatSchedulePresentation
    />,
  );
  const header = view.getByTestId('schedule-pinned-header');
  const list = () => view.getByTestId('calendar-screen');
  const material = view.getByTestId('schedule-pinned-material');
  expect(view.getAllByTestId('calendar-screen')).toHaveLength(1);
  expect(header).toContainElement(view.getByRole('header', { name: '일정' }));
  expect(header).toContainElement(view.getByTestId('calendar-month-title'));
  expect(header).toContainElement(view.getByTestId('schedule-pinned-weekdays'));
  expect(header).toContainElement(material);
  expect(material).toHaveProp('rectangularMaterial', true);
  expect(material).toHaveProp('pointerEvents', 'none');
  expect(header).not.toContainElement(list());
  expect(list()).not.toContainElement(header);
  expect(StyleSheet.flatten(header.props.style)).toMatchObject({
    position: 'absolute',
    top: 0,
  });
  const initial = list().props.contentOffset;
  const padding = () =>
    StyleSheet.flatten(list().props.contentContainerStyle).paddingTop;
  const layout = (height: number) =>
    fireEvent(header, 'layout', {
      nativeEvent: { layout: { x: 0, y: 0, width: 390, height } },
    });
  const scroll = jest.spyOn(VirtualizedList.prototype, 'scrollToOffset');
  try {
    expect(initial.y).toBeGreaterThan(0);
    await layout(96);
    expect(padding()).toBe(96);
    expect(list().props.contentOffset).toBe(initial);
    await fireEvent(list(), 'contentSizeChange', 390, 50_000_000);
    expect(scroll.mock.calls).toEqual([
      [{ offset: initial.y, animated: false }],
    ]);
    await layout(127);
    expect(padding()).toBe(127);
    await fireEvent(list(), 'contentSizeChange', 390, 50_000_031);
    expect(list().props.contentOffset).toBe(initial);
    expect(scroll).toHaveBeenCalledTimes(1);
  } finally {
    scroll.mockRestore();
  }
});

test('extends only the measured decoration through the owned viewport gutters, never across a division', async () => {
  const windowFrame = { x: 0, y: 0, width: 466, height: 678 };
  const frame: NavigationContentFrame = {
    side: 'right',
    windowFrame,
    viewportFrame: windowFrame,
    availableContentFrame: { x: 6, y: 48, width: 376, height: 630 },
    navigationFrame: { x: 406, y: 174, width: 48, height: 270 },
    reservedRegions: [],
  };
  const route = (geometry: NavigationContentFrame) => (
    <NavigationContentFrameContext.Provider value={geometry}>
      <CalendarLinkingScreen
        heading="일정"
        repository={repo}
        bridge={calendarBridge}
        continuousSchedule
        flatSchedulePresentation
      />
    </NavigationContentFrameContext.Provider>
  );
  const repo = repository(async () => []);
  const calendarBridge = bridge();
  const view = await render(route(frame));
  const header = () => view.getByTestId('schedule-pinned-header');
  const material = () => view.getByTestId('schedule-pinned-material');
  const fill = () => StyleSheet.flatten(material().parent?.props.style);
  const layout = (width: number) =>
    fireEvent(header(), 'layout', {
      nativeEvent: { layout: { x: 0, y: 0, width, height: 120 } },
    });
  await layout(336);
  expect(fill()).toMatchObject({ start: -26, top: -72, end: -104, bottom: 0 });
  expect(material().parent).toHaveProp('pointerEvents', 'none');
  expect(StyleSheet.flatten(header().props.style)).toMatchObject({
    left: 0,
    top: 0,
    right: 0,
  });
  expect(header()).toContainElement(view.getByRole('header', { name: '일정' }));
  expect(header()).toContainElement(
    view.getByTestId('schedule-pinned-weekdays'),
  );
  expect(
    StyleSheet.flatten(
      view.getByTestId('calendar-screen').props.contentContainerStyle,
    ).paddingTop,
  ).toBe(120);
  await layout(200);
  expect(fill()).toMatchObject({ start: 0, top: 0, end: 0, bottom: 0 });
  await view.rerender(
    route({
      ...frame,
      viewportFrame: { ...windowFrame, width: 400 },
    }),
  );
  await layout(336);
  expect(fill()).toMatchObject({ start: -26, end: -38 });
  await view.rerender(
    route({
      ...frame,
      reservedRegions: [
        {
          id: 'synthetic-seam',
          kind: 'division',
          isActive: true,
          frame: { x: 391, y: 0, width: 6, height: 678 },
          margins: { top: 0, right: 0, bottom: 0, left: 0 },
        },
      ],
    }),
  );
  expect(fill()).toMatchObject({ start: 0, top: 0, end: 0, bottom: 0 });
});
