import '../../../test-support/mocks/navigationLeaveRegistration';
import '../testSupport/mockMealPhotoNative';
import type { MealMenuRecognition } from '@orot/domain';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { mealIdsFor } from '../dietRegistration';
import { MealDetailRoute } from '../MealDetailRoute';
import { manualMenuItem } from '../mealEdits';
import { mealPhotoNative } from '../mealPhotoNative';
import type { MealMenuRecognitionGate } from '../mealMenuRecognitionGate';
import {
  fakeDietMenuAnalysis,
  passedGate,
} from '../testSupport/dietMenuAnalysisSupport';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';
import { preparedPhoto } from '../testSupport/dietTestSupport';

jest.mock('../../assistantAppearance/AssistantAppearanceProvider', () => ({
  useAssistantAppearance: () => ({ value: { name: '별' } }),
}));

let fixture: Awaited<ReturnType<typeof dietScreenFixture>>;
let mealId: string;

beforeEach(async () => {
  fixture = await dietScreenFixture();
  jest.mocked(mealPhotoNative).mockReturnValue(fixture.native);
  const photo = preparedPhoto('a');
  fixture.store(photo.id);
  const drafts = [{ key: photo.id, photos: [photo] }];
  await fixture.repository.saveDrafts(
    drafts,
    mealIdsFor(drafts),
    '2026-12-07T05:00:00.000Z',
  );
  mealId = `meal-${photo.id}`;
  fixture.session.update({ openMealId: mealId });
});

afterEach(() => fixture.close());

/** Stores AI-filled names and, optionally, the last analysis failure on the meal. */
async function withMenu(recognition: MealMenuRecognition | null = null) {
  const stored = (await fixture.repository.readMeal(mealId))!;
  await fixture.repository.updateMeal({
    ...stored.meal,
    menuItems: [
      { ...manualMenuItem('김치찌개'), nameSource: 'ai' },
      manualMenuItem('공깃밥'),
    ],
  });
  if (!recognition) return;
  const read = fixture.repository.readMeal.bind(fixture.repository);
  jest.spyOn(fixture.repository, 'readMeal').mockImplementation(async id => {
    const meal = await read(id);
    return meal ? { ...meal, menuRecognition: recognition } : meal;
  });
}

async function renderDetail(gate: MealMenuRecognitionGate = passedGate()) {
  const analysis = fakeDietMenuAnalysis({ gate });
  await render(
    <DietProviders
      repository={fixture.repository}
      session={fixture.session}
      analysis={analysis}
    >
      <MealDetailRoute actions={fixture.actions} />
    </DietProviders>,
  );
  await screen.findByTestId('diet-meal-photos');
  return analysis;
}

const failed = (
  reason: Extract<MealMenuRecognition, { status: 'failed' }>['reason'],
): MealMenuRecognition => ({
  status: 'failed',
  finishedAt: '2026-12-07T05:01:00.000Z',
  reason,
});

test('saved menus keep the stored AI name without displaying its source', async () => {
  await withMenu();
  await renderDetail();
  expect(screen.getByTestId('diet-meal-menu-item-0')).toHaveDisplayValue(
    '김치찌개',
  );
  expect(
    screen.getByTestId('diet-meal-menu-item-0').props.accessibilityLabel,
  ).not.toContain('AI');
  expect(
    screen.queryByTestId('diet-meal-menu-ai-0', {
      includeHiddenElements: true,
    }),
  ).toBeNull();
  expect(
    (await fixture.repository.readMeal(mealId))?.meal.menuItems[0]?.nameSource,
  ).toBe('ai');
});

test('the find button opens the analysis above the detail', async () => {
  const analysis = await renderDetail(passedGate('ready'));
  const button = await screen.findByRole('button', {
    name: '별이 분석',
  });
  expect(button).toHaveProp('testID', 'diet-meal-ai-menu');
  expect(within(button).getByText('별이 분석')).toBeVisible();
  await fireEvent.press(button);
  await waitFor(() =>
    expect(fixture.actions.push).toHaveBeenCalledWith('diet-menu-analysis'),
  );
  expect(analysis.check).toHaveBeenCalledWith('manual');
  expect(fixture.session.getState().analysis).toMatchObject({
    mealIds: [mealId],
    trigger: 'manual',
    next: 'detail',
    gate: { status: 'ready' },
  });
});

test('without a consent the find button names the recipient and opens the model settings', async () => {
  fixture.actions.push.mockImplementation(name => ({ name, key: name }));
  const analysis = await renderDetail(passedGate('consent_required'));
  expect(screen.queryByTestId('diet-menu-consent-missing')).toBeNull();
  await fireEvent.press(await screen.findByTestId('diet-meal-ai-menu'));
  const notice = await screen.findByTestId('diet-menu-consent-missing');
  expect(
    within(notice).getByText(
      'Synthetic recipient로 식단 사진을 보내는 데 아직 동의하지 않았어요. 모델 설정에서 동의하면 메뉴를 찾을 수 있어요.',
    ),
  ).toBeVisible();
  expect(fixture.actions.push).not.toHaveBeenCalled();
  expect(fixture.session.getState().analysis).toBeNull();
  await fireEvent.press(
    within(notice).getByRole('button', { name: '모델 설정 열기' }),
  );
  expect(fixture.actions.push.mock.calls).toEqual([['settings-provider']]);
  // The consent alone starts nothing: the person presses the button again.
  analysis.check.mockResolvedValue(passedGate('ready'));
  expect(analysis.run).not.toHaveBeenCalled();
  expect(screen.queryByTestId('diet-menu-consent-missing')).toBeNull();
  await fireEvent.press(screen.getByTestId('diet-meal-ai-menu'));
  await waitFor(() =>
    expect(fixture.actions.push).toHaveBeenLastCalledWith('diet-menu-analysis'),
  );
});

test.each([
  ['unselected', '사진을 분석할 모델을 선택해 주세요.'],
  ['unsupported', '현재 모델은 사진 분석을 지원하지 않아요'],
  ['unavailable', '지금은 선택한 모델로 사진을 분석할 수 없어요'],
] as const)(
  'without a photo model (%s) one line explains it',
  async (status, text) => {
    await renderDetail({ status });
    expect(screen.queryByTestId('diet-menu-find-hint')).toBeNull();
    await fireEvent.press(screen.getByTestId('diet-meal-ai-menu'));
    expect(await screen.findByTestId('diet-menu-find-hint')).toHaveTextContent(
      new RegExp(text.replace('.', '\\.')),
    );
    expect(fixture.actions.push).not.toHaveBeenCalledWith('diet-menu-analysis');
    await fireEvent.press(screen.getByTestId('diet-menu-open-model-settings'));
    expect(fixture.actions.push).toHaveBeenCalledWith('settings-provider');
  },
);

test('a found result shows once with the check request', async () => {
  fixture.session.update({
    menuResult: {
      mealId,
      trigger: 'registration',
      added: 2,
      overflow: 0,
      photoCount: 1,
      usedCount: 1,
    },
  });
  await renderDetail();
  expect(await screen.findByTestId('diet-menu-result')).toHaveTextContent(
    /메뉴 2개/,
  );
});

test('sign-in expiry offers the accounts screen', async () => {
  await withMenu(failed('auth'));
  await renderDetail();
  expect(await screen.findByTestId('diet-menu-result')).toHaveTextContent(
    /AI 계정에 다시 로그인해 주세요\./,
  );
  await fireEvent.press(screen.getByTestId('diet-menu-open-accounts'));
  expect(fixture.actions.push).toHaveBeenCalledWith('settings-accounts');
});

test.each([
  'invalid_response',
  // Only earlier versions stored this reason; its meals keep opening the same way.
  'timeout',
] as const)('no usable reply (%s) offers to find again', async reason => {
  await withMenu(failed(reason));
  await renderDetail();
  expect(await screen.findByTestId('diet-menu-result')).toHaveTextContent(
    /메뉴를 받지 못했어요/,
  );
  await fireEvent.press(screen.getByTestId('diet-menu-retry'));
  await waitFor(() =>
    expect(fixture.actions.push).toHaveBeenCalledWith('diet-menu-analysis'),
  );
});

test('not found is a warning without an action', async () => {
  await withMenu(failed('not_found'));
  await renderDetail();
  expect(await screen.findByTestId('diet-menu-result')).toHaveTextContent(
    '메뉴를 찾지 못했어요. 직접 입력해 주세요.',
  );
  expect(screen.queryByTestId('diet-menu-retry')).toBeNull();
});

test('editing an AI name keeps the nutrition snapshot, total, other menu and photos', async () => {
  await withMenu();
  const stored = (await fixture.repository.readMeal(mealId))!;
  const [first, other] = stored.meal.menuItems;
  const item = {
    ...first!,
    nutritionSource: 'official_db' as const,
    foodRef: {
      kind: 'official_db' as const,
      code: 'soup',
      dataVersion: 'kr-food-2026-12-07',
    },
    servingLabel: '100 mL',
    servingAmount: 100,
    servingUnit: 'ml' as const,
    nutrientsPerServing: { ...first!.nutrientsPerServing, energyKcal: 20 },
  };
  await fixture.repository.updateMeal({
    ...stored.meal,
    menuItems: [item, other!],
  });
  await renderDetail();
  expect(
    screen.getByTestId('diet-meal-total-macro-energyKcal'),
  ).toHaveTextContent(/^열량\s*20 kcal$/);
  await fireEvent(screen.getByTestId('diet-meal-menu-item-0'), 'endEditing', {
    nativeEvent: { text: '순두부찌개' },
  });
  await waitFor(() =>
    expect(screen.getByTestId('diet-meal-menu-item-0')).toHaveDisplayValue(
      '순두부찌개',
    ),
  );
  const after = (await fixture.repository.readMeal(mealId))!;
  expect(after.meal.menuItems).toEqual([
    { ...item, name: '순두부찌개', nameSource: 'manual' },
    other,
  ]);
  expect(after.photos).toEqual(stored.photos);
  expect(
    screen.getByTestId('diet-meal-total-macro-energyKcal'),
  ).toHaveTextContent(/^열량\s*20 kcal$/);
});
