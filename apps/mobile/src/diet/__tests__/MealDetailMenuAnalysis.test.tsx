import type { MealMenuRecognition } from '@orot/domain';
import {
  fireEvent,
  render,
  screen,
  waitFor,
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

jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: jest.fn(),
}));
jest.mock('../mealPhotoNative', () => ({
  ...jest.requireActual('../mealPhotoNative'),
  mealPhotoNative: jest.fn(),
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

test('AI names carry the badge and are read as AI found', async () => {
  await withMenu();
  await renderDetail();
  // The badge is decoration; VoiceOver reads the label of the field instead.
  const hidden = { includeHiddenElements: true };
  expect(
    await screen.findByTestId('diet-meal-menu-ai-0', hidden),
  ).toBeOnTheScreen();
  expect(screen.queryByTestId('diet-meal-menu-ai-1', hidden)).toBeNull();
  expect(
    screen.getByTestId('diet-meal-menu-item-0').props.accessibilityLabel,
  ).toBe('AI가 찾은 메뉴, 김치찌개');
});

async function openPhotoMenuOptions() {
  await fireEvent.press(screen.getByTestId('diet-meal-menu-add'));
  await fireEvent.press(screen.getByTestId('diet-meal-photo-menu-options'));
}

test('the find button opens the analysis above the detail', async () => {
  const analysis = await renderDetail(passedGate('consent_required'));
  expect(screen.queryByTestId('diet-meal-ai-menu')).toBeNull();
  await openPhotoMenuOptions();
  const button = await screen.findByTestId('diet-meal-ai-menu');
  expect(button).toHaveTextContent('Synthetic provider로 메뉴 찾기');
  await fireEvent.press(button);
  await waitFor(() =>
    expect(fixture.actions.push).toHaveBeenCalledWith('diet-menu-analysis'),
  );
  expect(analysis.check).toHaveBeenCalledWith('manual');
  expect(fixture.session.getState().analysis).toMatchObject({
    mealIds: [mealId],
    trigger: 'manual',
    next: 'detail',
    gate: { status: 'consent_required' },
  });
});

test.each([
  ['unselected', '메뉴를 찾을 AI를 먼저 골라 주세요.'],
  ['unsupported', '선택한 AI는 사진을 볼 수 없어요'],
] as const)(
  'without a photo model (%s) one line explains it',
  async (status, text) => {
    await renderDetail({ status });
    expect(screen.queryByTestId('diet-menu-find-hint')).toBeNull();
    await openPhotoMenuOptions();
    expect(await screen.findByTestId('diet-menu-find-hint')).toHaveTextContent(
      new RegExp(text.replace('.', '\\.')),
    );
    expect(screen.queryByTestId('diet-meal-ai-menu')).toBeNull();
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
      sentCount: 1,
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

test('no reply offers to find again', async () => {
  await withMenu(failed('timeout'));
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
  expect(screen.getByTestId('diet-nutrition-meal')).toHaveTextContent(
    /열량 20 kcal · 음식 2개 중 1개 기준/,
  );
  await fireEvent(screen.getByTestId('diet-meal-menu-item-0'), 'endEditing', {
    nativeEvent: { text: '순두부찌개' },
  });
  await waitFor(() =>
    expect(
      screen.queryByTestId('diet-meal-menu-ai-0', {
        includeHiddenElements: true,
      }),
    ).toBeNull(),
  );
  const after = (await fixture.repository.readMeal(mealId))!;
  expect(after.meal.menuItems).toEqual([
    { ...item, name: '순두부찌개', nameSource: 'manual' },
    other,
  ]);
  expect(after.photos).toEqual(stored.photos);
  expect(screen.getByTestId('diet-nutrition-meal')).toHaveTextContent(
    /열량 20 kcal · 음식 2개 중 1개 기준/,
  );
});
