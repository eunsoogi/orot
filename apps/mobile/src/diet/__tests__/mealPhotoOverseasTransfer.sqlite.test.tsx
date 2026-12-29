import { mealPhotoSettingsFixture } from '../testSupport/mealPhotoSettingsFixture';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { optionRecipient } from '../../providers/selection/selectedAiProviderResolution';
import { resetInferenceConsentReceipts } from '../../storage/inferenceConsentStorage';
import { unifiedConsentChoicesStore } from '../../storage/unifiedConsentChoices';
import { dietClassificationModelStore } from '../dietClassificationModel';
import { mealMenuClassificationModelStore } from '../mealMenuClassificationModel';
import { agreeToMealPhotos } from '../testSupport/agreeToMealPhotos';
import { mealPhotoVendors } from '../testSupport/mealPhotoVendorDouble';
import { localMealMenuRecognitionConsent } from '../mealMenuRecognitionConsent';

// The gate reads its real store here, not the shared "already selected" setup.
jest.mock('../../agent/execution/overseasTransferSelection', () =>
  jest.requireActual('../../agent/execution/overseasTransferSelection'),
);

const row = 'inference-disclosure-overseas-transfer-checkbox';
const confirm = 'provider-selection-confirm';
let f: Awaited<ReturnType<typeof mealPhotoSettingsFixture>>;
const choose = (overseasTransfer: boolean) =>
  unifiedConsentChoicesStore.choose({ overseasTransfer });
beforeAll(async () => {
  f = await mealPhotoSettingsFixture();
});
beforeEach(async () => {
  await f.reset();
  await choose(false);
});
afterAll(() => f.end());

// Two services of different companies: the gate answers the same for both.
test.each(mealPhotoVendors)(
  'a stored menu photo consent sends nothing while the overseas row is unselected: %s',
  async vendor => {
    await agreeToMealPhotos(f, vendor);
    const meal = 'gated-' + vendor;
    await f.addMeal(meal);
    const conversation = await f.grants.read('conversation');
    expect(conversation).not.toBeNull();

    await choose(false);
    for (const trigger of ['registration', 'manual'] as const)
      expect(await f.findMenu(meal, trigger)).toBe('consent_required');
    expect(f.requests).toEqual([]);
    // The registration switch is not a withdrawal and stays as it was.
    expect(await f.ports.automatic()).toBe(true);
    expect(await f.grants.read('conversation')).toEqual(conversation);

    await choose(true);
    expect(await f.findMenu(meal, 'registration')).toBe('ready');
    expect(f.requests).toHaveLength(1);
  },
);

test('a stored day photo consent sends nothing while the overseas row is unselected', async () => {
  await agreeToMealPhotos(f);
  await choose(false);
  expect(await f.sortDay()).toEqual([]);
  expect(f.requests).toEqual([]);
  await choose(true);
  expect(await f.sortDay()).toHaveLength(1);
  expect(f.requests).toHaveLength(1);
});

test('the row without a photo consent sends nothing', async () => {
  const option = await f.connect('anthropic-api');
  await dietClassificationModelStore.save({
    providerId: option.provider.id,
    modelId: option.modelId,
  });
  await choose(true);
  expect(await f.sortDay()).toEqual([]);
  expect(f.requests).toEqual([]);
});

test('confirming an already approved model asks only for the row and rewrites no consent', async () => {
  const option = await agreeToMealPhotos(f);
  const conversation = await f.grants.read('conversation');
  await choose(false);

  const { view, saved } = await f.chooseConversation(option);
  await f.confirm();
  await f.sheet();
  expect(screen.getByTestId('inference-disclosure-allow')).toBeDisabled();
  await fireEvent.press(screen.getByTestId(row));
  await f.allow();
  await waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
  expect(await unifiedConsentChoicesStore.read()).toMatchObject({
    overseasTransfer: true,
  });
  expect(await f.grants.read('conversation')).toEqual(conversation);
  expect(await f.sortDay()).toHaveLength(1);
  await view.unmount();

  // The same confirmation asks nothing any more.
  const again = await f.chooseConversation(option);
  await f.confirm();
  await waitFor(() => expect(again.saved).toHaveBeenCalledTimes(1));
  expect(screen.queryByTestId('inference-disclosure-sheet')).toBeNull();
  await again.view.unmount();
});

test.each([
  ['menu', mealMenuClassificationModelStore],
  ['diet', dietClassificationModelStore],
] as const)(
  'confirming an already approved %s model asks only for the row and rewrites no consent',
  async (kind, store) => {
    await choose(true);
    const option = await f.connect('anthropic-api');
    let view = await f.choosePanel(kind, option);
    await f.confirm();
    await f.sheet();
    await f.allow();
    await waitFor(async () =>
      expect(await store.loadStrict()).toMatchObject({
        modelId: option.modelId,
      }),
    );
    await waitFor(() => expect(screen.queryByTestId(confirm)).toBeNull());
    await view.unmount();
    const receipts = async () =>
      (await f.database.execute('SELECT * FROM inference_consent_receipts'))
        .rows;
    const before = await receipts();
    expect(before).toHaveLength(1);
    await choose(false);

    view = await f.choosePanel(kind, option);
    await f.confirm();
    await f.sheet();
    expect(screen.getByTestId('inference-disclosure-allow')).toBeDisabled();
    await fireEvent.press(screen.getByTestId(row));
    await f.allow();
    await waitFor(() => expect(screen.queryByTestId(confirm)).toBeNull());
    expect(await unifiedConsentChoicesStore.read()).toMatchObject({
      overseasTransfer: true,
    });
    expect(await receipts()).toEqual(before);
    await view.unmount();
  },
);

test('unselecting the row withdraws every photo consent', async () => {
  const option = await agreeToMealPhotos(f);
  const target = {
    providerId: option.provider.id,
    modelId: option.modelId,
    recipient: optionRecipient(option),
  };
  const recorded = () => localMealMenuRecognitionConsent().recorded(target);
  expect(await recorded()).toBe(true);
  await resetInferenceConsentReceipts();
  expect(await unifiedConsentChoicesStore.read()).toMatchObject({
    overseasTransfer: false,
  });
  expect(await recorded()).toBe(false);
  expect(await f.grants.read('conversation')).toBeNull();
  // Selecting the row again brings no consent back.
  await choose(true);
  expect(await recorded()).toBe(false);
  expect(await f.sortDay()).toEqual([]);
  expect(f.requests).toEqual([]);
});
