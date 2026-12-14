import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { AppButton } from '../../layout/AppButton';
import { MealDetailPhotoMenuAction } from '../MealDetailPhotoMenuAction';
import type { DietMenuFindState } from '../useDietMenuFind';

const mockAppearance = { value: { name: '오롯' } };
let mockLocale = 'ko-KR';
jest.mock('../../i18n', () => ({
  ...jest.requireActual<typeof import('../../i18n')>('../../i18n'),
  appLocaleTag: () => mockLocale,
}));
jest.mock('../../assistantAppearance/AssistantAppearanceProvider', () => ({
  useAssistantAppearance: () => mockAppearance,
}));

const available = { status: 'available', providerName: 'Synthetic' } as const;

test.each<[boolean, DietMenuFindState, RegExp, boolean]>([
  [false, available, /식사 사진을 먼저/, false],
  [true, { status: 'checking' }, /확인하고 있어요/, false],
  [true, { status: 'unsupported' }, /현재 모델은 사진 분석을 지원하지/, true],
  [
    true,
    { status: 'unavailable' },
    /지금은 선택한 모델로 사진을 분석할 수 없어요/,
    true,
  ],
])(
  'discloses only the relevant recovery action',
  async (hasPhotos, state, message, hasSettings) => {
    const onFind = jest.fn();
    const onSettings = jest.fn();
    await render(
      <MealDetailPhotoMenuAction
        disabled={false}
        searchAction={<AppButton title="음식 검색" onPress={jest.fn()} />}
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
    const actions = within(screen.getByTestId('diet-meal-menu-add-actions'));
    expect(actions.getByRole('button', { name: '음식 검색' })).toBeVisible();
    expect(actions.getByRole('button', { name: '오롯이 분석' })).toBeVisible();
    expect(actions.queryByTestId('diet-menu-find-hint')).toBeNull();
    expect(actions.queryByTestId('diet-menu-open-model-settings')).toBeNull();
    const help = screen.getByTestId('diet-meal-photo-help');
    expect(help).toHaveStyle({
      alignSelf: 'stretch',
      alignItems: 'flex-start',
    });
    if (hasSettings) {
      const recovery = within(help).getByTestId(
        'diet-menu-open-model-settings',
      );
      expect(recovery).toBeVisible();
      await fireEvent.press(recovery);
      expect(onSettings).toHaveBeenCalledTimes(1);
    }
    expect(onFind).not.toHaveBeenCalled();
    if (!hasSettings) expect(onSettings).not.toHaveBeenCalled();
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
  expect(screen.getByRole('button', { name: '오롯이 분석' })).toBeVisible();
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
  expect(screen.getByRole('button', { name: '오롯이 분석' })).toBeVisible();
  mockAppearance.value.name = '보라';
  try {
    await view.rerender(action(true));
    const button = screen.getByRole('button', {
      name: '보라가 분석',
    });
    expect(button).toBeVisible();
    expect(onFind).not.toHaveBeenCalled();
    await fireEvent.press(button);
    expect(onFind).toHaveBeenCalledTimes(1);
  } finally {
    mockAppearance.value.name = '오롯';
  }
});

test('non-Korean catalog formatting does not add any Korean particle', async () => {
  mockAppearance.value.name = 'Alex';
  mockLocale = 'en-US';
  try {
    await render(
      <MealDetailPhotoMenuAction
        disabled={false}
        hasPhotos
        state={available}
        onFind={jest.fn()}
        onSettings={jest.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: 'Alex 분석' })).toBeVisible();
    expect(mockAppearance.value.name).toBe('Alex');
  } finally {
    mockAppearance.value.name = '오롯';
    mockLocale = 'ko-KR';
  }
});
