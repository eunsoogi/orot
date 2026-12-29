import { wholeSettingsFixture } from '../testSupport/wholeSettingsFixture';
import { screen, waitFor } from '@testing-library/react-native';
import { calendarModelStore } from '../../calendarModelSettings/calendarModelStore';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import {
  inferenceConsentReceipts,
  resetInferenceConsentReceipts,
} from '../../storage/inferenceConsentStorage';
import { settingsConsentAuthority } from '../../storage/settingsConsentAuthority';
import { savedSettingsSlots } from '../../storage/settingsConsentSnapshot';
import { readSettingsVoicePairSelection } from '../../storage/settingsVoicePairSelection';
import { unifiedConsentChoicesStore } from '../../storage/unifiedConsentChoices';
import { voiceSettingsStore } from '../../voiceSettings/voiceSettingsStore';
import { dietClassificationModelStore } from '../dietClassificationModel';
import { mealMenuClassificationModelStore } from '../mealMenuClassificationModel';
import {
  pairOf,
  saveModels,
  saveModelsAs,
  settle,
} from '../testSupport/modelSettingsPage';

// The gate reads its real store here, not the shared "already selected" setup.
jest.mock('../../agent/execution/overseasTransferSelection', () =>
  jest.requireActual('../../agent/execution/overseasTransferSelection'),
);

/** One `동의` stores everything or leaves every setting and consent as it was. */
let f: Awaited<ReturnType<typeof wholeSettingsFixture>>;
beforeAll(async () => {
  f = await wholeSettingsFixture();
});
beforeEach(async () => {
  await f.reset();
  await resetInferenceConsentReceipts();
});
afterAll(() => f.end());

const full = new Error('Synthetic full disk');
/** Everything that a save in the model settings can change, and that decides a send. */
async function state() {
  const rows = async (table: string, order: string) =>
    (await f.database.execute(`SELECT * FROM ${table} ORDER BY ${order}`)).rows;
  return {
    overseas: (await unifiedConsentChoicesStore.read()).overseasTransfer,
    choices: await Promise.all(
      [
        providerSelectionStore,
        calendarModelStore,
        dietClassificationModelStore,
        mealMenuClassificationModelStore,
      ].map(store => store.load()),
    ),
    voice: await voiceSettingsStore.load(),
    pair: await readSettingsVoicePairSelection(f.database as never),
    allowed: await Promise.all(
      savedSettingsSlots.map(slot => settingsConsentAuthority(slot).current()),
    ),
    grants: (await rows('settings_inference_grants', 'slot, domain')).filter(
      row => row.state === 'active',
    ),
    receipts: await rows('inference_consent_receipts', 'digest'),
  };
}
type Option = Awaited<ReturnType<typeof f.connect>>;
async function agreeToMenu(option: Option) {
  const view = await f.choosePanel('menu', option);
  await f.confirm();
  await f.sheet();
  await f.allow();
  await waitFor(() => expect(screen.queryByTestId(saveModels)).toBeNull());
  await settle();
  await view.unmount();
}
let meal = '';
let meals = 0;
/** Every section has a model, and every consent is stored. */
async function allConsented() {
  const claude = await f.connect('anthropic-api');
  const gemini = await f.connect('gemini-api');
  await f.withoutConsents(claude, gemini);
  await agreeToMenu(gemini);
  meal = 'consented-' + ++meals;
  await f.addMeal(meal);
  return { claude, gemini };
}
/** What the consents of `allConsented` let out: the day photo and the menu photo. */
async function sendsAsBefore() {
  f.receivers.length = 0;
  expect(await f.sortDay()).toEqual([['synthetic-photo', 'food']]);
  expect(await f.findMenu(meal, 'manual')).toBe('ready');
  expect(f.receivers).toEqual(['anthropic-api', 'gemini-api']);
}
function refuse(step: 'receipt' | 'choice' | 'overseas') {
  if (step === 'receipt')
    return jest
      .spyOn(inferenceConsentReceipts, 'save')
      .mockRejectedValueOnce(full);
  if (step === 'choice')
    return jest
      .spyOn(mealMenuClassificationModelStore, 'replaceOwned')
      .mockRejectedValueOnce(full);
  // The write is stored, and only its answer is lost.
  const choose = unifiedConsentChoicesStore.choose;
  const spy = jest.spyOn(unifiedConsentChoicesStore, 'choose');
  const stored = spy.getMockImplementation() ?? choose;
  return spy.mockImplementationOnce(async value => {
    await stored(value);
    throw full;
  });
}

test.each(['receipt', 'choice', 'overseas'] as const)(
  'a failed %s after the overseas choice was off leaves everything as before, and the choice off',
  async step => {
    const { claude } = await allConsented();
    await unifiedConsentChoicesStore.choose({ overseasTransfer: false });
    const before = await state();
    const view = await f.choosePanel('menu', claude);
    await f.confirm();
    await f.sheet();
    refuse(step);
    await f.allow();
    expect(await screen.findByRole('alert')).toBeTruthy();
    // The chosen model stays on the page and can be saved again.
    expect(screen.getByTestId(saveModels)).toBeEnabled();
    expect(await state()).toEqual(before);
    expect(before.overseas).toBe(false);
    await f.addMeal('refused-' + step);
    expect(await f.sortDay()).toEqual([]);
    for (const trigger of ['registration', 'manual'] as const)
      expect(await f.findMenu('refused-' + step, trigger)).not.toBe('ready');
    expect(f.requests).toEqual([]);
    await view.unmount();
  },
);

test.each(['receipt', 'choice'] as const)(
  'a failed %s keeps the selected overseas choice and every earlier consent',
  async step => {
    const { claude } = await allConsented();
    const before = await state();
    expect(before.overseas).toBe(true);
    const view = await f.choosePanel('menu', claude);
    // Day sorting has the same model, but menus are a scope of their own.
    await f.confirm();
    await f.sheet();
    refuse(step);
    await f.allow();
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(await state()).toEqual(before);
    await view.unmount();
    await sendsAsBefore();
  },
);

test('a Conversation model whose later consent fails gives way to the earlier one', async () => {
  const { claude, gemini } = await allConsented();
  // The menu model has no consent, so the same sheet asks for it.
  await saveModelsAs(claude, mealMenuClassificationModelStore);
  const before = await state();
  expect(before.choices[0]).toMatchObject(pairOf(claude));
  expect(before.allowed[0]).not.toBeNull();
  const { view, saved } = await f.chooseConversation(gemini);
  await f.confirm();
  await f.sheet();
  refuse('receipt');
  await f.allow();
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(saved).not.toHaveBeenCalled();
  expect(await state()).toEqual(before);
  await view.unmount();
  expect(await f.sortDay()).toEqual([['synthetic-photo', 'food']]);
  expect(await f.findMenu(meal, 'manual')).toBe('consent_required');
  expect(f.receivers).toEqual(['anthropic-api']);
});

test('a voice pair whose later consent fails gives way to the earlier pair', async () => {
  await allConsented();
  // The calendar model lost its consent, so the same sheet asks for it.
  await settingsConsentAuthority('calendar').suspend();
  const before = await state();
  expect(before.pair).toMatchObject({ backendModel: 'gpt-6-sol' });
  const { view, saved } = await f.pressVoiceSave('gpt-6-luna');
  await f.sheet();
  await f.refuseGrant('calendar');
  await f.allow();
  await waitFor(() =>
    expect(screen.queryByTestId('inference-disclosure-sheet')).toBeNull(),
  );
  await settle();
  await f.acceptGrants();
  expect(saved).not.toHaveBeenCalled();
  expect(await state()).toEqual(before);
  await view.unmount();
  await sendsAsBefore();
});

test('a withdrawal during a save that fails brings nothing back', async () => {
  const { claude } = await allConsented();
  const view = await f.choosePanel('menu', claude);
  await f.confirm();
  await f.sheet();
  jest
    .spyOn(inferenceConsentReceipts, 'save')
    .mockImplementationOnce(async () => {
      await resetInferenceConsentReceipts();
      throw full;
    });
  await f.allow();
  expect(await screen.findByRole('alert')).toBeTruthy();
  await view.unmount();
  const { allowed, receipts } = await state();
  expect(allowed).toEqual([null, null, null, null]);
  expect(receipts).toEqual([]);
  expect(await f.sortDay()).toEqual([]);
  expect(await f.findMenu(meal, 'manual')).not.toBe('ready');
  expect(f.requests).toEqual([]);
});

// Last in this file: from here on no stored consent counts until the app restarts.
test('when putting it back fails too, nothing is sent', async () => {
  const { claude } = await allConsented();
  await unifiedConsentChoicesStore.choose({ overseasTransfer: false });
  const view = await f.choosePanel('menu', claude);
  await f.confirm();
  await f.sheet();
  await f.database.execute(
    `CREATE TRIGGER refuse_undo BEFORE DELETE ON inference_consent_receipts
     BEGIN SELECT RAISE(ABORT, 'disk full'); END`,
  );
  refuse('overseas');
  await f.allow();
  expect(await screen.findByRole('alert')).toBeTruthy();
  await f.database.execute('DROP TRIGGER refuse_undo');
  await view.unmount();
  expect((await unifiedConsentChoicesStore.read()).overseasTransfer).toBe(
    false,
  );
  // Also not with the overseas choice from the privacy settings.
  await unifiedConsentChoicesStore.choose({ overseasTransfer: true });
  expect(await f.sortDay()).toEqual([]);
  expect(await f.findMenu(meal, 'manual')).not.toBe('ready');
  expect(f.requests).toEqual([]);
});
