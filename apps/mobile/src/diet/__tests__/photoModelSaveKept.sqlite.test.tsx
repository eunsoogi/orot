import '../../../test-support/mocks/navigationLeaveRegistration';
import { mealPhotoSettingsFixture } from '../testSupport/mealPhotoSettingsFixture';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { installDisplayTransitions } from '../../../test-support/displayTransitions';
import { appleFoundationModelsProvider } from '../../providers/apple';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { SettingsPrivacyConsentRoute } from '../../routes/SettingsPrivacyConsentRoute';
import {
  inferenceConsentReceipts,
  resetInferenceConsentReceipts,
} from '../../storage/inferenceConsentStorage';
import { unifiedConsentChoicesStore } from '../../storage/unifiedConsentChoices';
import { mealMenuClassificationModelStore } from '../mealMenuClassificationModel';
import {
  appleOption,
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

/** What stays, and what ends, once a menu model and its consent were saved. */
const sheet = 'inference-disclosure-sheet';
const transitions = installDisplayTransitions();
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
type Option = Awaited<ReturnType<typeof f.connect>>;
/** Chooses a menu model, presses save and leaves its consent open. */
async function askFor(option: Option) {
  const view = await f.choosePanel('menu', option);
  await f.confirm();
  await f.sheet();
  return view;
}
async function agreeTo(option: Option) {
  const view = await askFor(option);
  await f.allow();
  await waitFor(() => expect(screen.queryByTestId(saveModels)).toBeNull());
  await view.unmount();
}

test.each(['cancel', 'close'])(
  '%s keeps the earlier menu model and its consent, and stores nothing',
  async button => {
    const claude = await f.connect('anthropic-api');
    const gemini = await f.connect('gemini-api');
    await agreeTo(claude);
    const before = await receipts();
    const view = await askFor(gemini);
    if (button === 'cancel') await f.cancel();
    else
      await fireEvent(
        screen.getByTestId('inference-disclosure-modal'),
        'requestClose',
      );
    await settle();
    expect(screen.queryByTestId(sheet)).toBeNull();
    await view.unmount();
    expect(await receipts()).toEqual(before);
    expect(await mealMenuClassificationModelStore.loadStrict()).toMatchObject(
      pairOf(claude),
    );
    expect(f.requests).toEqual([]);
    await f.addMeal(button);
    expect(await f.findMenu(button, 'manual')).toBe('ready');
    expect(f.receivers).toEqual(['anthropic-api']);
  },
);

test.each(['choice', 'consent'] as const)(
  'a %s that cannot be stored shows the error and allows nothing',
  async part => {
    const gemini = await f.connect('gemini-api');
    const view = await askFor(gemini);
    const failure =
      part === 'choice'
        ? jest
            .spyOn(mealMenuClassificationModelStore, 'replaceOwned')
            .mockRejectedValueOnce(new Error('locked'))
        : jest
            .mocked(inferenceConsentReceipts.save)
            .mockRejectedValueOnce(new Error('disk full'));
    await f.allow();
    expect(await screen.findByRole('alert')).toBeTruthy();
    if (part === 'choice') failure.mockRestore();
    expect(await receipts()).toEqual([]);
    await f.addMeal('failed-' + part);
    expect(await f.findMenu('failed-' + part, 'manual')).not.toBe('ready');
    expect(f.requests).toEqual([]);

    // The same save can be tried again.
    await f.confirm();
    await f.sheet();
    await f.allow();
    await waitFor(() => expect(screen.queryByTestId(saveModels)).toBeNull());
    expect(await f.findMenu('failed-' + part, 'manual')).toBe('ready');
    await view.unmount();
  },
);

test('a meal photo consent that fails with the Conversation save shows the error', async () => {
  const { view } = await f.chooseConversation(await f.connect('anthropic-api'));
  await f.confirm();
  await f.sheet();
  jest
    .mocked(inferenceConsentReceipts.save)
    .mockRejectedValueOnce(new Error('disk full'));
  await f.allow();
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(await receipts()).toEqual([]);
  await f.addMeal('conversation-failed');
  expect(await providerSelectionStore.load()).toBeNull();
  expect(await f.findMenu('conversation-failed', 'manual')).not.toBe('ready');
  expect(f.requests).toEqual([]);
  await view.unmount();
});

test('the unselected overseas row stops the photos, and selecting it in the privacy settings is enough', async () => {
  await agreeTo(await f.connect('anthropic-api'));
  const before = await receipts();
  await f.addMeal('row');
  await unifiedConsentChoicesStore.choose({ overseasTransfer: false });
  expect(await f.findMenu('row', 'manual')).toBe('consent_required');
  expect(f.requests).toEqual([]);

  const row = 'unified-consent-overseas-transfer-checkbox';
  const view = await render(
    <SettingsPrivacyConsentRoute onOpenPrivacyPolicy={jest.fn()} />,
  );
  await waitFor(() => expect(screen.getByTestId(row)).toBeEnabled());
  await fireEvent.press(screen.getByTestId(row));
  await waitFor(async () =>
    expect(await f.findMenu('row', 'manual')).toBe('ready'),
  );
  expect(f.requests).toHaveLength(1);
  expect(await receipts()).toEqual(before);
  await view.unmount();
});

test('another account or service ends the consent, and its save asks once', async () => {
  await agreeTo(await f.connect('anthropic-api'));
  await f.addMeal('changed');
  const other = await f.connect('anthropic-api', 'b'.repeat(64));
  expect(await f.findMenu('changed', 'manual')).toBe('consent_required');
  await agreeTo(other);
  const gemini = await f.connect('gemini-api');
  await saveModelsAs(gemini, mealMenuClassificationModelStore);
  expect(await f.findMenu('changed', 'manual')).toBe('consent_required');
  expect(f.requests).toEqual([]);
  const view = await askFor(gemini);
  expect(namedRecipients()).toEqual(['Google Cloud API']);
  await f.allow();
  await waitFor(() => expect(screen.queryByTestId(saveModels)).toBeNull());
  await view.unmount();
  expect(await f.findMenu('changed', 'manual')).toBe('ready');
  expect(f.receivers).toEqual(['gemini-api']);
});

test('after a withdrawal the settings ask nothing by themselves and keep every saved model', async () => {
  const claude = await f.connect('anthropic-api');
  await saveModelsAs(appleOption, providerSelectionStore);
  await agreeTo(claude);
  await f.addMeal('withdrawn');
  await resetInferenceConsentReceipts();
  let shown = '';
  // Leaving the page and opening it again shows the same.
  for (let visit = 0; visit < 2; visit += 1) {
    const view = await openModelSettings([appleOption, claude]);
    await screen.findByTestId('menu-feature-model-model');
    await settle();
    const page = () => JSON.stringify(screen.toJSON());
    shown ||= page();
    expect(page()).toBe(shown);
    await transitions(() => {
      expect(page()).toBe(shown);
      expect(screen.queryByTestId(sheet)).toBeNull();
      expect(screen.queryByTestId(saveModels)).toBeNull();
      expect(screen.queryByText('식단 사진 전송 동의하기')).toBeNull();
      expect(screen.queryByText('통합 동의')).toBeNull();
    });
    await view.unmount();
  }
  expect(await f.ports.automatic()).toBe(false);
  expect(await f.findMenu('withdrawn', 'registration')).toBe('disabled');
  expect(await f.findMenu('withdrawn', 'manual')).toBe('consent_required');
  expect(await f.sortDay()).not.toContainEqual(['synthetic-photo', 'food']);
  expect(f.requests).toEqual([]);
});
