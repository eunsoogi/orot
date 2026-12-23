import '../../../test-support/mocks/safeArea';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { newMealFromPhotos } from '@orot/domain';
import { Dimensions, StyleSheet } from 'react-native';
import { MealTimeSection } from '../MealTimeSection';

const originalDimensions = {
  window: Dimensions.get('window'),
  screen: Dimensions.get('screen'),
};

afterEach(async () => {
  await act(() => Dimensions.set(originalDimensions));
});

function changeFontScale(fontScale: number) {
  const dimensions = { width: 740, height: 700, scale: 1, fontScale };
  return act(() => Dimensions.set({ window: dimensions, screen: dimensions }));
}

test('the real inline meal calendar keeps top actions outside the measured wide trailing gutter', async () => {
  await changeFontScale(1);
  const timestamp = '2026-12-07T05:00:00.000Z';
  const meal = newMealFromPhotos(
    'synthetic-meal',
    [
      {
        capturedAt: timestamp,
        utcOffsetMinutes: 0,
        timeSource: 'imported',
      },
    ],
    timestamp,
  );
  const save = jest.fn(async () => true);
  await render(
    <MealTimeSection
      disabled={false}
      onSave={save}
      stored={{
        meal,
        photos: [],
        menuRecognition: null,
        deletedAt: null,
      }}
    />,
  );
  await fireEvent.press(screen.getByTestId('diet-meal-time-edit'));
  const modal = within(screen.getByTestId('diet-meal-time-modal'));
  const sensor = modal.getByTestId('navigation-window-geometry-sensor', {
    includeHiddenElements: true,
  });
  const bodyStyle = () =>
    StyleSheet.flatten(
      modal.getByTestId('diet-meal-time-window-body').props.style,
    );
  const windowID = 'beac3add-e5aa-4a48-bfae-d98a3c8c7a77';
  const observe = (width: number) =>
    fireEvent(sensor, 'geometryChange', {
      nativeEvent: {
        windowObservationID: windowID,
        windowBounds: { x: 0, y: 0, width, height: 700 },
        viewportBounds: { x: 0, y: 0, width, height: 700 },
        safeAreaInsets: { top: 0, bottom: 0, left: 0, right: 0 },
        reservedRegionsSupported: true,
        reservedRegions: [],
        navigationSide: 'bottom',
        hasHinge: false,
      },
    });
  const layOutContent = (width: number) =>
    fireEvent(modal.getByTestId('diet-meal-time-scroll-content'), 'layout', {
      nativeEvent: { layout: { x: 0, y: 0, width, height: 518 } },
    });

  const expectDock = () => {
    expect(bodyStyle().paddingTop).toBeUndefined();
    expect(modal.getByTestId('diet-meal-time-actions')).toHaveProp(
      'layoutMode',
      'bottom',
    );
    expect(modal.queryByTestId('diet-meal-time-actions-top-lane')).toBeNull();
  };
  const expectTop = () => {
    expect(bodyStyle().paddingTop).toBeUndefined();
    expect(modal.getByTestId('diet-meal-time-actions-top-lane')).toBeVisible();
    expect(modal.queryByTestId('diet-meal-time-actions')).toBeNull();
    expect(modal.getAllByTestId('diet-meal-time-save')).toHaveLength(1);
  };

  expectDock();
  await observe(740);
  expectDock();
  await layOutContent(456);
  expectTop();
  expect(bodyStyle().overflow).toBeUndefined();
  expect(modal.getByTestId('diet-meal-time-imported')).toBeVisible();
  expect(modal.getByTestId('diet-meal-time-sheet')).toBeVisible();
  expect(modal.getByTestId('diet-meal-time-picker')).toBeVisible();
  expect(modal.getAllByTestId('diet-meal-time-save')).toHaveLength(1);

  await observe(375);
  await layOutContent(375);
  expectDock();
  await observe(680);
  await layOutContent(456);
  expectDock();
  await observe(740);
  await layOutContent(456);
  expectTop();
  await changeFontScale(1.4);
  await layOutContent(456);
  expectDock();
  await changeFontScale(1);
  await layOutContent(456);
  expectTop();
  const staleSave = modal.getByTestId('diet-meal-time-save').props.onPress;
  await fireEvent(sensor, 'geometryChange', {
    nativeEvent: { windowDetached: windowID },
  });
  expect(bodyStyle().paddingTop).toBeUndefined();
  expect(modal.getByTestId('diet-meal-time-picker')).toBeVisible();
  expect(modal.queryByTestId('diet-meal-time-actions')).toBeNull();
  expect(modal.queryByTestId('diet-meal-time-actions-top-lane')).toBeNull();
  await act(() => staleSave());
  expect(save).not.toHaveBeenCalled();
  await observe(740);
  await layOutContent(456);
  expectTop();

  await fireEvent(modal.getByTestId('diet-meal-time-picker'), 'change', {
    nativeEvent: {
      timestamp: Date.parse('2026-12-07T06:00:00.000Z'),
      utcOffset: 0,
    },
  });
  await fireEvent.press(modal.getByTestId('diet-meal-time-save'));
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({ timeSource: 'manual' }),
  );
});
