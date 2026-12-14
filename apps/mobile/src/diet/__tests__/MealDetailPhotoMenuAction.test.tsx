import { fireEvent, render, screen } from '@testing-library/react-native';
import { MealDetailPhotoMenuAction } from '../MealDetailPhotoMenuAction';
import type { DietMenuFindState } from '../useDietMenuFind';

const available = { status: 'available', providerName: 'Synthetic' } as const;

test.each<[boolean, DietMenuFindState, RegExp, boolean]>([
  [false, available, /식사 사진을 먼저/, false],
  [true, { status: 'checking' }, /확인하고 있어요/, false],
  [true, { status: 'unsupported' }, /현재 모델은 사진 분석을 지원하지/, true],
])(
  'discloses only the relevant recovery action',
  async (hasPhotos, state, message, hasSettings) => {
    const onFind = jest.fn();
    const onSettings = jest.fn();
    await render(
      <MealDetailPhotoMenuAction
        disabled={false}
        hasPhotos={hasPhotos}
        state={state}
        onFind={onFind}
        onSettings={onSettings}
      />,
    );
    expect(screen.queryByTestId('diet-menu-find-hint')).toBeNull();
    await fireEvent.press(screen.getByTestId('diet-meal-ai-menu'));
    expect(screen.getByTestId('diet-menu-find-hint')).toHaveTextContent(
      message,
    );
    expect(Boolean(screen.queryByTestId('diet-menu-open-model-settings'))).toBe(
      hasSettings,
    );
    expect(onFind).not.toHaveBeenCalled();
    expect(onSettings).not.toHaveBeenCalled();
  },
);

test('an available analysis starts only from the explicit action', async () => {
  const onFind = jest.fn();
  await render(
    <MealDetailPhotoMenuAction
      disabled={false}
      hasPhotos
      state={available}
      onFind={onFind}
      onSettings={jest.fn()}
    />,
  );
  expect(onFind).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByTestId('diet-meal-ai-menu'));
  expect(onFind).toHaveBeenCalledTimes(1);
  expect(screen.queryByTestId('diet-menu-find-hint')).toBeNull();
});
