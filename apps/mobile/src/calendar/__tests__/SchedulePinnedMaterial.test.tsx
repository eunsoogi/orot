import { fireEvent, render } from '@testing-library/react-native';
import { StyleSheet, VirtualizedList } from 'react-native';
import CalendarLinkingScreen from '../CalendarLinkingScreen';
import { bridge, repository } from '../calendarLinkingTestFixtures';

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
