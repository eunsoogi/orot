import '../../../test-support/mocks/memoryDatabase';
import '../../../test-support/mocks/safeArea';
import { act, fireEvent, screen, within } from '@testing-library/react-native';
import { readMeal } from '@orot/storage';
import type { ComponentProps } from 'react';
import * as nativeLayout from '../../layout/measureModalScrollCloseFrames';
import {
  firstShortModal,
  modalWindowSensorID,
  tallModalPresenter,
} from '../../layout/testSupport/firstShortModalGeometryFixture';
import {
  closeID,
  connection,
  editor,
  geometry,
  id,
  openLink,
  overlay,
  registerNutritionLinkFixture,
  roll,
  sensor,
  sheet,
} from '../testSupport/mealNutritionLinkModalFixture';

type InputProps = ComponentProps<
  typeof import('../../layout/PillTextInput').PillTextInput
>;
const mockFocus = jest.fn();
jest.mock('../../layout/PillTextInput', () => {
  const actual = jest.requireActual('../../layout/PillTextInput');
  const { createElement, useImperativeHandle } = jest.requireActual('react');
  return {
    ...actual,
    PillTextInput({ inputRef, ...props }: InputProps) {
      // The host has no native text-input instance. Observe only its focus port.
      useImperativeHandle(inputRef, () => ({ focus: mockFocus }), [inputRef]);
      return createElement(actual.PillTextInput, props);
    },
  };
});

registerNutritionLinkFixture();

test('when no safe 44pt slot exists, use the owned dismissal then restore a usable measured rail', async () => {
  await editor();
  const parent = screen.getByTestId(modalWindowSensorID, sensor);
  const full = tallModalPresenter('right');
  await geometry(parent, full);
  await openLink();
  const child = within(sheet()).getByTestId(modalWindowSensorID, sensor);
  const stage = screen.getByTestId('diet-food-search-surface-stage');
  const short = firstShortModal('right', 60);
  const native = jest
    .spyOn(nativeLayout, 'measureModalInlineCloseFrames')
    .mockImplementation((_root, _body, _leading, publish) => {
      const frame = full.windowBounds;
      const lane = {
        x: 124,
        y: 34,
        width: frame.width - 248,
        height: frame.height - 50,
      };
      publish({ rootSize: frame, clip: lane, content: lane, leading: lane });
    });
  try {
    await fireEvent(stage, 'layout', {
      nativeEvent: { layout: full.windowBounds },
    });
    await geometry(child, short);
    expect(native).toHaveBeenCalled();
    expect(screen.queryByTestId(overlay)).toBeNull();
    expect(screen.queryByTestId(closeID)).toBeNull();
    expect(screen.getByTestId('diet-food-search-screen')).toHaveProp(
      'keyboardDismissMode',
      'on-drag',
    );
    const oldEscape = screen.getByTestId('diet-food-search-surface').props
      .onAccessibilityEscape;
    await fireEvent(
      screen.getByTestId('diet-food-search-input'),
      'accessibilityEscape',
    );
    expect(screen.queryByTestId('diet-food-search-input')).toBeNull();
    await openLink();
    await act(async () => oldEscape());
    const nextStage = screen.getByTestId('diet-food-search-surface-stage');
    await fireEvent(nextStage, 'layout', {
      nativeEvent: { layout: full.windowBounds },
    });
    await geometry(
      within(sheet()).getByTestId(modalWindowSensorID, sensor),
      full,
    );
    expect(screen.getByTestId(closeID + '-surface')).toHaveProp(
      'layoutMode',
      'right',
    );
    expect(screen.queryByTestId(overlay)).toBeNull();
    await fireEvent.press(screen.getByTestId(closeID));
    expect(screen.queryByTestId('diet-food-search-input')).toBeNull();
    expect((await readMeal(connection.database, id))?.meal.menuItems).toEqual([
      roll,
    ]);
  } finally {
    native.mockRestore();
  }
});

test('the active layer alone can focus or close while returning from a result to Search', async () => {
  mockFocus.mockClear();
  try {
    await editor();
    const full = tallModalPresenter('right');
    await geometry(screen.getByTestId(modalWindowSensorID, sensor), full);
    const menuSearch = screen.getByTestId('diet-meal-food-search');
    await fireEvent.press(menuSearch);
    const query = screen.getByTestId('diet-food-search-input');
    await fireEvent.changeText(query, '김밥');
    await fireEvent(sheet(), 'show');
    expect(mockFocus).toHaveBeenCalled();
    const stage = screen.getByTestId('diet-food-search-surface-stage');
    await fireEvent(stage, 'layout', {
      nativeEvent: { layout: full.windowBounds },
    });
    await geometry(
      within(sheet()).getByTestId(modalWindowSensorID, sensor),
      full,
    );
    const staleSearchClose = screen.getByTestId(closeID + '-surface').props
      .onAction;
    const result = await screen.findByRole('button', {
      name: '김밥, 330 mL, 99킬로칼로리',
    });
    await fireEvent.press(result);
    await screen.findByTestId('diet-food-portion-action');
    mockFocus.mockClear();
    await fireEvent(sheet(), 'show');
    expect(mockFocus).not.toHaveBeenCalled();
    expect(screen.queryByTestId('diet-food-search-input')).toBeNull();
    await act(async () =>
      staleSearchClose({ nativeEvent: { id: 'page:close-food-search' } }),
    );
    expect(screen.getByTestId('diet-food-portion-action')).toBeVisible();
    expect(screen.getByTestId('diet-food-editor-back-surface')).toHaveProp(
      'layoutMode',
      'right',
    );
    await fireEvent.press(screen.getByTestId('diet-food-editor-back'));
    expect(screen.getByTestId('diet-food-search-input')).toHaveDisplayValue(
      '김밥',
    );
    expect(screen.getByTestId(closeID + '-surface')).toHaveProp(
      'layoutMode',
      'right',
    );
    expect((await readMeal(connection.database, id))?.meal.menuItems).toEqual([
      roll,
    ]);
  } finally {
    mockFocus.mockClear();
  }
});
