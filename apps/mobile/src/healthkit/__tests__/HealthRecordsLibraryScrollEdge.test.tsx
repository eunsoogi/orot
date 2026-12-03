import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import {
  NavigationContentFrameContext,
  type NavigationContentFrame,
} from '../../navigation/navigationContentFrame';
import { HealthRecordsLibraryScreen } from '../HealthRecordsLibraryScreen';

const windowFrame = { x: 0, y: 0, width: 466, height: 678 };
const frame: NavigationContentFrame = {
  side: 'right',
  windowFrame,
  viewportFrame: windowFrame,
  availableContentFrame: { ...windowFrame, width: 382 },
  reservedRegions: [],
  navigationFrame: { x: 406, y: 174, width: 48, height: 270 },
};

test('lends the rail only to the full-width health library list and horizontal chip strip', async () => {
  await render(
    <NavigationContentFrameContext.Provider value={frame}>
      <HealthRecordsLibraryScreen
        loadObservations={async () => ({ records: [], nextCursor: null })}
        onBack={jest.fn()}
        onOpenHealthImport={jest.fn()}
        onOpenDetail={jest.fn()}
      />
    </NavigationContentFrameContext.Provider>,
  );
  const owner = screen.getByTestId('health-records-primary-scroll-host');
  await fireEvent(owner, 'layout', { nativeEvent: { layout: { width: 382 } } });
  const list = screen.getByTestId('health-records-scroll');
  const menu = screen.getByTestId('health-record-category-filter');
  expect(StyleSheet.flatten(list.props.style)).toMatchObject({
    marginRight: -84,
  });
  expect(StyleSheet.flatten(list.props.contentContainerStyle)).toMatchObject({
    paddingRight: 104,
    paddingHorizontal: 20,
  });
  expect(list.props.scrollIndicatorInsets.right).toBe(0);
  expect(StyleSheet.flatten(menu.parent?.props.style)).toMatchObject({
    marginRight: -104,
  });
  expect(StyleSheet.flatten(menu.props.contentContainerStyle)).toMatchObject({
    paddingRight: 104,
  });

  await fireEvent(owner, 'layout', { nativeEvent: { layout: { width: 340 } } });
  expect(StyleSheet.flatten(list.props.style)?.marginRight).toBeUndefined();
  expect(
    StyleSheet.flatten(menu.parent?.props.style)?.marginRight,
  ).toBeUndefined();
});

test('recalculates the category strip touch clearance when the Records rail reflows', async () => {
  const loadObservations = async () => ({ records: [], nextCursor: null });
  const onBack = jest.fn();
  const onOpenHealthImport = jest.fn();
  const onOpenDetail = jest.fn();
  const library = (contentFrame: NavigationContentFrame) => (
    <NavigationContentFrameContext.Provider value={contentFrame}>
      <HealthRecordsLibraryScreen
        loadObservations={loadObservations}
        onBack={onBack}
        onOpenHealthImport={onOpenHealthImport}
        onOpenDetail={onOpenDetail}
      />
    </NavigationContentFrameContext.Provider>
  );
  const view = await render(library(frame));
  const measurePanel = (width: number) =>
    fireEvent(
      screen.getByTestId('health-records-primary-scroll-host'),
      'layout',
      {
        nativeEvent: { layout: { x: 0, y: 0, width, height: 678 } },
      },
    );
  const shield = () =>
    screen.queryByTestId('navigation-edge-menu-touch-clearance', {
      includeHiddenElements: true,
    });
  const selected = (filter: string) =>
    screen.getByTestId(`health-record-filter-${filter}`).props
      .accessibilityState?.selected;

  await measurePanel(382);
  expect(StyleSheet.flatten(shield()?.props.style)).toMatchObject({
    right: 0,
    width: 84,
  });
  await fireEvent.press(screen.getByTestId('health-record-filter-heart_rate'));
  expect(selected('heart_rate')).toBe(true);

  await view.rerender(
    library({
      ...frame,
      availableContentFrame: { ...windowFrame, width: 342 },
      navigationFrame: { x: 366, y: 174, width: 88, height: 270 },
    }),
  );
  // A previous panel measurement must not keep the menu in the new rail.
  expect(shield()).toBeNull();
  await measurePanel(342);
  expect(StyleSheet.flatten(shield()?.props.style)).toMatchObject({
    right: 0,
    width: 124,
  });
  expect(selected('heart_rate')).toBe(true);

  await view.rerender(
    library({
      ...frame,
      side: 'bottom',
      availableContentFrame: { ...windowFrame, height: 610 },
      navigationFrame: { x: 0, y: 610, width: 466, height: 68 },
    }),
  );
  await measurePanel(466);
  expect(shield()).toBeNull();
  await fireEvent.press(screen.getByTestId('health-record-filter-workouts'));
  expect(selected('workouts')).toBe(true);
});
