import { mealPhotoSettingsFixture } from '../testSupport/mealPhotoSettingsFixture';
import { act, screen, waitFor } from '@testing-library/react-native';
import { disclosureFor } from '../../agent/execution/modelSettingsDisclosure';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { dietClassificationModelStore } from '../dietClassificationModel';
import { mealMenuClassificationModelStore } from '../mealMenuClassificationModel';
import { t } from '../../i18n';
import { reviewMealPhotosForOption } from '../mealPhotoSettingsConsent';
import { dayText, menuText } from '../testSupport/mealPhotoConsentTexts';

const mealRecords =
  '하루 요약과 진료 질문에 필요한 식단 기록(식사 시각, 끼니, 메뉴 이름)을 글로만 보내요.';
const noMealPhotos = '이 권한으로는 식단 사진이나 대화 사진을 보내지 않아요.';

let f: Awaited<ReturnType<typeof mealPhotoSettingsFixture>>;
beforeAll(async () => {
  f = await mealPhotoSettingsFixture();
});
beforeEach(() => f.reset());
afterAll(() => f.end());

describe.each([
  ['anthropic-api', 'Anthropic API', 'Claude Meal'],
  ['gemini-api', 'Google Cloud API', 'Gemini Meal'],
] as const)('menu photos, %s', (vendor, recipient, title) => {
  test('one agreement in the model settings covers registration and the button', async () => {
    const option = await f.connect(vendor);
    const view = await f.choosePanel('menu', option);
    await f.confirm();
    expect(await f.shownText()).toContain(menuText(recipient, title));
    // Nothing is saved while the consent is still open.
    expect(await mealMenuClassificationModelStore.loadStrict()).toBeNull();
    await f.allow();
    await waitFor(async () =>
      expect(await mealMenuClassificationModelStore.loadStrict()).toEqual({
        providerId: vendor,
        modelId: option.modelId,
      }),
    );
    await waitFor(async () =>
      expect((await f.ports.check('registration')).status).toBe('ready'),
    );
    await view.unmount();

    await f.addMeal(`registered-${vendor}`, { photos: 2 });
    await f.addMeal(`button-${vendor}`, { photos: 1 });
    expect(await f.findMenu(`registered-${vendor}`, 'registration')).toBe(
      'ready',
    );
    expect(await f.findMenu(`button-${vendor}`, 'manual')).toBe('ready');
    expect(f.requests.map(photos => photos.length)).toEqual([2, 1]);
  });

  test('cancelling saves no model, no consent, and sends nothing', async () => {
    const view = await f.choosePanel('menu', await f.connect(vendor));
    await f.confirm();
    await f.sheet();
    await f.cancel();
    await act(async () => undefined);
    expect(await mealMenuClassificationModelStore.loadStrict()).toBeNull();
    await view.unmount();
    // Even the same model chosen elsewhere has no consent for these photos.
    await mealMenuClassificationModelStore.save({
      providerId: vendor,
      modelId: (await f.connect(vendor)).modelId,
    });
    await f.addMeal(`cancelled-${vendor}`);
    expect(await f.findMenu(`cancelled-${vendor}`, 'manual')).toBe(
      'consent_required',
    );
    expect(f.requests).toEqual([]);
  });
});

test('the day sorting model asks for the sorted photos, once', async () => {
  const option = await f.connect('anthropic-api');
  let view = await f.choosePanel('diet', option);
  await f.confirm();
  const text = await f.shownText();
  expect(text).toContain(dayText('Anthropic API', 'Claude Meal'));
  expect(text).not.toContain('그 식사의 사진 전부를');
  await f.cancel();
  await act(async () => undefined);
  expect(await dietClassificationModelStore.loadStrict()).toBeNull();
  await f.confirm();
  await f.sheet();
  await f.allow();
  await waitFor(async () =>
    expect(await f.sortDay()).toEqual([['synthetic-photo', 'food']]),
  );
  expect(f.requests).toHaveLength(1);
  await view.unmount();

  // The same model confirmed again asks nothing more.
  view = await f.choosePanel('diet', option);
  await f.confirm();
  await waitFor(() =>
    expect(screen.queryByTestId('provider-selection-confirm')).toBeNull(),
  );
  expect(screen.queryByTestId('inference-disclosure-sheet')).toBeNull();
  await view.unmount();
});

test('one model for both uses shows both texts and records both with one tap', async () => {
  const option = await f.connect('anthropic-api');
  await dietClassificationModelStore.save({
    providerId: option.provider.id,
    modelId: option.modelId,
  });
  const view = await f.choosePanel('menu', option);
  await f.confirm();
  const text = await f.shownText();
  expect(text).toContain(menuText('Anthropic API', 'Claude Meal'));
  expect(text).toContain(dayText('Anthropic API', 'Claude Meal'));
  await f.allow();
  await waitFor(async () =>
    expect((await f.ports.check('manual')).status).toBe('ready'),
  );
  await waitFor(async () =>
    expect(await f.sortDay()).toEqual([['synthetic-photo', 'food']]),
  );
  await view.unmount();
});

test('the Conversation model that also finds menus names meal photos in its consent', async () => {
  const option = await f.connect('anthropic-api');
  const { view, saved } = await f.chooseConversation(option);
  await f.confirm();
  const text = await f.shownText();
  expect(text).toContain(menuText('Anthropic API', 'Claude Meal'));
  await f.cancel();
  await act(async () => undefined);
  expect(await providerSelectionStore.loadStrict()).toBeNull();
  await f.confirm();
  await f.sheet();
  await f.allow();
  await waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
  expect((await f.ports.check('registration')).status).toBe('ready');
  await view.unmount();
});

test('with its own menu model the meal photos go to that model only', async () => {
  const menu = await f.connect('gemini-api');
  await mealMenuClassificationModelStore.save({
    providerId: menu.provider.id,
    modelId: menu.modelId,
  });
  const { view } = await f.chooseConversation(await f.connect('anthropic-api'));
  await f.confirm();
  const text = await f.shownText();
  expect(text).toContain(menuText('Google Cloud API', 'Gemini Meal'));
  expect(text).not.toContain(menuText('Anthropic API', 'Claude Meal'));
  await f.cancel();
  await view.unmount();
});

test('beside the menu text the meal records do not rule meal photos out', async () => {
  const option = await f.connect('anthropic-api');
  const review = await reviewMealPhotosForOption('conversation', option);
  const text = (mealPhotos: typeof review) =>
    disclosureFor(
      'conversation',
      option,
      undefined,
      undefined,
      false,
      undefined,
      mealPhotos,
    )!.information;
  expect(text(review)).toContain(mealRecords);
  expect(text(review)).toContain(menuText('Anthropic API', 'Claude Meal'));
  expect(text(review)).not.toContain(noMealPhotos);
  expect(text(null)).toContain(
    `${mealRecords} ${noMealPhotos} ${t('modelSettings.consentMealRecordsSwitch')}`,
  );
});
