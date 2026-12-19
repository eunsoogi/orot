import '../../../test-support/mocks/safeArea';
import { fireEvent, render, screen } from '@testing-library/react-native';
import type { MealEntry } from '@orot/domain';
import { MealFoodEditor } from '../MealFoodEditor';
import { NavigationGeometryProvider } from '../../navigation/NavigationGeometryProvider';
import type { NavigationGeometryPayload } from '../../navigation/navigationGeometry';

jest.mock('../localMealFoodSearch', () => ({
  searchLocalMealFoods: jest.fn(async () => []),
}));

const attached = '17dc5743-a01b-4096-81a1-49b578af8233';
const measured = '21d5273d-359a-4116-8dd3-46d8169f5b81';

function searchWindow(side: 'left' | 'right') {
  return {
    windowBounds: { x: 0, y: 0, width: 880, height: 760 },
    viewportBounds: { x: 0, y: 0, width: 880, height: 760 },
    safeAreaInsets: {
      top: 34,
      right: 0,
      bottom: 16,
      left: side === 'left' ? 84 : 0,
    },
    reservedRegionsSupported: true,
    reservedRegions: [],
    hasHinge: true,
    navigationSide: side,
    navigationWidth: 48,
    navigationFrame: {
      x: side === 'left' ? 16 : 816,
      y: 42,
      width: 48,
      height: 670,
    },
    windowObservationID: attached,
    attachedRailReceipt: measured,
  } satisfies NavigationGeometryPayload & {
    windowObservationID: string;
    attachedRailReceipt: string;
  };
}

async function showFoodSearch(side: 'left' | 'right') {
  const at = '2026-12-18T04:00:00.000Z';
  const meal: MealEntry = {
    id: 'meal-synthetic',
    occurredAt: at,
    utcOffsetMinutes: 540,
    timeSource: 'manual',
    detectedAt: null,
    slot: 'lunch',
    slotSource: 'auto',
    menuItems: [],
    partySize: null,
    createdAt: at,
    updatedAt: at,
  };
  const saved = jest.fn(async () => true);
  await render(
    <NavigationGeometryProvider>
      <MealFoodEditor
        meal={meal}
        disabled={false}
        onSave={saved}
        onChanged={jest.fn()}
      />
    </NavigationGeometryProvider>,
  );
  const sensors = () =>
    screen.getAllByTestId('navigation-window-geometry-sensor', {
      includeHiddenElements: true,
    });
  const emit = (nativeEvent: object, owner: 'route' | 'sheet' = 'sheet') =>
    fireEvent(sensors().at(owner === 'route' ? -1 : 0)!, 'geometryChange', {
      nativeEvent,
    });
  const layout = (height: number) =>
    fireEvent(screen.getByTestId('diet-food-search-surface-stage'), 'layout', {
      nativeEvent: { layout: { x: 0, y: 0, width: 880, height } },
    });
  const source = searchWindow(side);
  await emit(source, 'route');
  await fireEvent.press(screen.getByTestId('diet-meal-food-search'));
  await fireEvent(await screen.findByTestId('diet-food-search-sheet'), 'show');
  await fireEvent.changeText(
    await screen.findByTestId('diet-food-search-input'),
    '합성 검색',
  );
  expect(await screen.findByText('찾은 음식이 없어요.')).toBeVisible();
  await layout(source.windowBounds.height);
  await emit(source);
  return { source, emit, layout, saved };
}

test.each(['left', 'right'] as const)(
  'keeps the actual food search Close on the %s rail when its keyboard opens during a missing native axis',
  async side => {
    const { source, emit, layout, saved } = await showFoodSearch(side);
    const rail = () => screen.getByTestId('diet-food-search-close-surface');
    expect(rail()).toHaveProp('layoutMode', side);
    const keyboardTop = 442;
    const pending = {
      ...source,
      viewportBounds: { ...source.viewportBounds, height: keyboardTop },
      dockedKeyboardFrame: { x: 100, y: keyboardTop, width: 680, height: 318 },
      hasHinge: undefined,
      hingeObservationPending: true,
      navigationSide: undefined,
      navigationWidth: undefined,
      navigationFrame: undefined,
      attachedRailReceipt: undefined,
    };
    await layout(keyboardTop);
    expect(rail()).toHaveProp('layoutMode', side);
    await emit(pending);
    expect(rail()).toHaveProp('layoutMode', side);
    expect(screen.getAllByTestId('diet-food-search-close')).toHaveLength(1);
    expect(screen.getByTestId('diet-food-search-input')).toHaveDisplayValue(
      '합성 검색',
    );
    expect(screen.getByText('찾은 음식이 없어요.')).toBeVisible();
    await emit({
      ...source,
      viewportBounds: pending.viewportBounds,
      dockedKeyboardFrame: pending.dockedKeyboardFrame,
    });
    expect(rail()).toHaveProp('layoutMode', side);
    await fireEvent.press(screen.getByTestId('diet-food-search-close'));
    expect(screen.queryByTestId('diet-food-search-input')).toBeNull();
    expect(saved).not.toHaveBeenCalled();
  },
);
