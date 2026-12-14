import { fireEvent, render, screen } from '@testing-library/react-native';
import { MealDetailPhotoMenuAction } from '../MealDetailPhotoMenuAction';
import type { DietMenuFindState } from '../useDietMenuFind';

const mockAppearance = { value: { name: '별' } };
jest.mock('../../assistantAppearance/AssistantAppearanceProvider', () => ({
  useAssistantAppearance: () => mockAppearance,
}));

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
  expect(
    screen.getByRole('button', { name: '별이 사진을 분석해요' }),
  ).toBeVisible();
  expect(onFind).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByTestId('diet-meal-ai-menu'));
  expect(onFind).toHaveBeenCalledTimes(1);
  expect(screen.queryByTestId('diet-menu-find-hint')).toBeNull();
});

test('a configured name change updates the CTA without starting analysis', async () => {
  const onFind = jest.fn();
  const action = (hasPhotos: boolean) => (
    <MealDetailPhotoMenuAction
      disabled={false}
      hasPhotos={hasPhotos}
      state={available}
      onFind={onFind}
      onSettings={jest.fn()}
    />
  );
  const view = await render(action(false));
  expect(
    screen.getByRole('button', { name: '별이 사진을 분석해요' }),
  ).toBeVisible();
  mockAppearance.value.name = '보라';
  try {
    await view.rerender(action(true));
    const button = screen.getByRole('button', {
      name: '보라가 사진을 분석해요',
    });
    expect(button).toBeVisible();
    expect(onFind).not.toHaveBeenCalled();
    await fireEvent.press(button);
    expect(onFind).toHaveBeenCalledTimes(1);
  } finally {
    mockAppearance.value.name = '별';
  }
});
