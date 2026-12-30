import { mealPhotoSettingsFixture } from '../testSupport/mealPhotoSettingsFixture';
import { screen, waitFor } from '@testing-library/react-native';
import { calendarModelStore } from '../../calendarModelSettings/calendarModelStore';
import {
  chooseSystemOption,
  systemChoices,
} from '../../layout/testSupport/systemSelectionTestSupport';
import { appleFoundationModelsProvider } from '../../providers/apple';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { resetInferenceConsentReceipts } from '../../storage/inferenceConsentStorage';
import { unifiedConsentChoicesStore } from '../../storage/unifiedConsentChoices';
import { dietClassificationModelStore } from '../dietClassificationModel';
import { mealMenuClassificationModelStore } from '../mealMenuClassificationModel';
import { dayText, menuText } from '../testSupport/mealPhotoConsentTexts';
import {
  appleOption,
  chooseModel,
  namedRecipients,
  openModelSettings,
  pairOf,
  saveModels,
  saveModelsAs,
  settle,
} from '../testSupport/modelSettingsPage';

// The gate reads its real store here, not the shared "already selected" setup.
jest.mock('../../agent/execution/overseasTransferSelection', () =>
  jest.requireActual('../../agent/execution/overseasTransferSelection'),
);

/** One save asks once, for everything that the saved models still lack. */
const sheet = 'inference-disclosure-sheet';
const overseas = 'inference-disclosure-overseas-transfer-checkbox';
let f: Awaited<ReturnType<typeof mealPhotoSettingsFixture>>;
beforeAll(async () => {
  f = await mealPhotoSettingsFixture();
  jest
    .spyOn(appleFoundationModelsProvider, 'getAvailability')
    .mockResolvedValue({ status: 'available', contextWindowTokens: 4096 });
});
beforeEach(async () => {
  await f.reset();
  await resetInferenceConsentReceipts();
});
afterAll(() => f.end());

const receipts = async () =>
  (await f.database.execute('SELECT * FROM inference_consent_receipts')).rows;
const saved = async () => {
  await waitFor(() => expect(screen.queryByTestId(saveModels)).toBeNull());
  await settle();
  expect(screen.queryByTestId(sheet)).toBeNull();
};
const noOldControls = () => {
  expect(screen.queryByTestId(sheet)).toBeNull();
  expect(screen.queryByText('식단 사진 전송 동의하기')).toBeNull();
  expect(screen.queryByText('통합 동의')).toBeNull();
};

test('models on the device: a save asks only for the literature search and can do without it', async () => {
  await saveModelsAs(
    appleOption,
    providerSelectionStore,
    calendarModelStore,
    dietClassificationModelStore,
    mealMenuClassificationModelStore,
  );
  const view = await openModelSettings([appleOption]);
  await settle();
  noOldControls();
  for (const feature of ['calendar', 'diet', 'menu'] as const) {
    await chooseModel(feature, appleOption, 'Apple');
    await f.press(await screen.findByTestId(saveModels));
    await f.sheet();
    expect(namedRecipients()).toEqual(['Europe PMC']);
    await f.press(screen.getByText('동의 없이 저장'));
    await saved();
  }
  expect(await f.grants.read('conversation', 'medical-search')).toBeNull();
  expect(await unifiedConsentChoicesStore.read()).toMatchObject({
    overseasTransfer: false,
  });
  expect(await receipts()).toEqual([]);
  expect(f.requests).toEqual([]);
  await view.unmount();
});

test('Conversation on the device, menus outside: choosing the checked model again asks once', async () => {
  const claude = await f.connect('anthropic-api');
  await saveModelsAs(
    appleOption,
    providerSelectionStore,
    dietClassificationModelStore,
  );
  await saveModelsAs(claude, mealMenuClassificationModelStore);
  await f.addMeal('mixed', { photos: 2 });
  const view = await openModelSettings([appleOption, claude]);
  const model = 'menu-feature-model-model';
  await waitFor(() =>
    expect(
      systemChoices(model).find(choice => choice.label === claude.displayName),
    ).toMatchObject({ checked: true }),
  );
  await settle();
  noOldControls();
  expect(screen.queryByTestId(saveModels)).toBeNull();
  expect(await f.findMenu('mixed', 'manual')).toBe('consent_required');

  await chooseSystemOption(model, claude.displayName);
  await f.press(await screen.findByTestId(saveModels));
  expect(await f.shownText()).toContain(
    menuText('Anthropic API', 'Claude Meal'),
  );
  expect(namedRecipients()).toEqual(['Anthropic API', 'Europe PMC']);
  expect(screen.getByTestId(overseas)).toBeTruthy();
  expect(f.requests).toEqual([]);
  await f.allow();
  await saved();
  expect(await receipts()).toHaveLength(1);
  expect(await unifiedConsentChoicesStore.read()).toMatchObject({
    overseasTransfer: true,
  });
  expect(await providerSelectionStore.loadStrict()).toMatchObject(
    pairOf(appleOption),
  );
  // An earlier withdrawal turned the registration off; the button sends the photos.
  expect(await f.findMenu('mixed', 'registration')).toBe('disabled');
  expect(f.requests).toEqual([]);
  expect(await f.findMenu('mixed', 'manual')).toBe('ready');
  expect(f.requests.map(photos => photos.length)).toEqual([2]);
  expect(f.receivers).toEqual(['anthropic-api']);

  // What was agreed is not asked again.
  await chooseSystemOption(model, claude.displayName);
  await f.press(await screen.findByTestId(saveModels));
  await saved();
  expect(await receipts()).toHaveLength(1);
  await view.unmount();
});

test('menus follow the Conversation model: its one consent covers the meal photos', async () => {
  const claude = await f.connect('anthropic-api');
  const { view, saved: committed } = await f.chooseConversation(claude);
  await f.confirm();
  expect(await f.shownText()).toContain(
    menuText('Anthropic API', 'Claude Meal'),
  );
  await f.allow();
  await waitFor(() => expect(committed).toHaveBeenCalledTimes(1));
  await settle();
  expect(screen.queryByTestId(sheet)).toBeNull();
  await view.unmount();
  await f.addMeal('follows');
  expect(await f.findMenu('follows', 'manual')).toBe('ready');
  expect(f.receivers).toEqual(['anthropic-api']);
  const page = await openModelSettings([claude]);
  await settle();
  noOldControls();
  await page.unmount();
});

test('two services: one save asks for both, and the other section asks nothing more', async () => {
  const claude = await f.connect('anthropic-api');
  const gemini = await f.connect('gemini-api');
  await saveModelsAs(gemini, mealMenuClassificationModelStore);
  const conversation = await f.chooseConversation(claude);
  await f.confirm();
  expect(await f.shownText()).toContain(
    menuText('Google Cloud API', 'Gemini Meal'),
  );
  expect(namedRecipients()).toEqual([
    'Anthropic API',
    'Europe PMC',
    'Google Cloud API',
  ]);
  await f.allow();
  await waitFor(() => expect(conversation.saved).toHaveBeenCalledTimes(1));
  await settle();
  expect(screen.queryByTestId(sheet)).toBeNull();
  await conversation.view.unmount();
  await f.addMeal('two');
  expect(await f.findMenu('two', 'manual')).toBe('ready');

  const menu = await f.choosePanel('menu', gemini);
  await f.confirm();
  await saved();
  await menu.unmount();
  expect(f.receivers).toEqual(['gemini-api']);
});

test('one model for menus and day sorting: one consent with both texts allows both', async () => {
  const claude = await f.connect('anthropic-api');
  await saveModelsAs(claude, dietClassificationModelStore);
  const view = await f.choosePanel('menu', claude);
  await f.confirm();
  const text = await f.shownText();
  expect(text).toContain(menuText('Anthropic API', 'Claude Meal'));
  expect(text).toContain(dayText('Anthropic API', 'Claude Meal'));
  expect(namedRecipients()).toEqual(['Anthropic API']);
  await f.allow();
  await saved();
  await view.unmount();
  expect(await receipts()).toHaveLength(2);
  await f.addMeal('both');
  expect(await f.findMenu('both', 'manual')).toBe('ready');
  expect(await f.sortDay()).toHaveLength(1);
  expect(f.requests).toHaveLength(2);
});
