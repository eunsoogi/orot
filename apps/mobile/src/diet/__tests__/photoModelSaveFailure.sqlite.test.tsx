import { mealPhotoSettingsFixture } from '../testSupport/mealPhotoSettingsFixture';
import { screen, waitFor } from '@testing-library/react-native';
import { calendarModelStore } from '../../calendarModelSettings/calendarModelStore';
import {
  inferenceConsentReceipts,
  resetInferenceConsentReceipts,
} from '../../storage/inferenceConsentStorage';
import { settingsConsentAuthority } from '../../storage/settingsConsentAuthority';
import { unifiedConsentChoicesStore } from '../../storage/unifiedConsentChoices';
import { dietClassificationModelStore } from '../dietClassificationModel';
import { mealMenuClassificationModelStore } from '../mealMenuClassificationModel';
import { saveModels, saveModelsAs } from '../testSupport/modelSettingsPage';

// The gate reads its real store here, not the shared "already selected" setup.
jest.mock('../../agent/execution/overseasTransferSelection', () =>
  jest.requireActual('../../agent/execution/overseasTransferSelection'),
);

/** One consent that cannot be stored whole counts for nothing, also not in part. */
let f: Awaited<ReturnType<typeof mealPhotoSettingsFixture>>;
beforeAll(async () => {
  f = await mealPhotoSettingsFixture();
});
beforeEach(async () => {
  await f.reset();
  await resetInferenceConsentReceipts();
});
afterAll(() => f.end());

const receipts = async () =>
  (await f.database.execute('SELECT * FROM inference_consent_receipts')).rows;
const saved = () =>
  waitFor(() => expect(screen.queryByTestId(saveModels)).toBeNull());
/** The database refuses the receipt that would be written after `kept` others. */
async function refuseReceiptAfter(kept: number) {
  await f.database.execute(
    `CREATE TRIGGER refuse_receipt BEFORE INSERT ON inference_consent_receipts
     WHEN (SELECT COUNT(*) FROM inference_consent_receipts) >= ${kept}
     BEGIN SELECT RAISE(ABORT, 'disk full'); END`,
  );
  return () => f.database.execute('DROP TRIGGER refuse_receipt');
}

test.each([0, 1])(
  'menus and day sorting with one model: a failure after %i stored receipts leaves none',
  async kept => {
    const claude = await f.connect('anthropic-api');
    await saveModelsAs(claude, dietClassificationModelStore);
    const view = await f.choosePanel('menu', claude);
    await f.confirm();
    await f.sheet();
    const accept = await refuseReceiptAfter(kept);
    await f.allow();
    expect(await screen.findByRole('alert')).toBeTruthy();
    await accept();
    expect(await receipts()).toEqual([]);
    const meal = 'partial-' + kept;
    await f.addMeal(meal);
    // The menu model is the one from before, which was none.
    expect(await mealMenuClassificationModelStore.loadStrict()).toBeNull();
    expect(await f.findMenu(meal, 'manual')).not.toBe('ready');
    expect(await f.sortDay()).toEqual([]);
    expect(f.requests).toEqual([]);

    await f.confirm();
    await f.sheet();
    await f.allow();
    await saved();
    expect(await receipts()).toHaveLength(2);
    await view.unmount();
  },
);

test.each([false, true])(
  'Conversation, joined with the calendar model %s: its consent does not count when the meal photo part fails',
  async joined => {
    const claude = await f.connect('anthropic-api');
    if (joined) await saveModelsAs(claude, calendarModelStore);
    const { view, saved: committed } = await f.chooseConversation(claude);
    await f.confirm();
    await f.sheet();
    const accept = await refuseReceiptAfter(0);
    await f.allow();
    expect(await screen.findByRole('alert')).toBeTruthy();
    await accept();
    expect(committed).not.toHaveBeenCalled();
    for (const slot of ['conversation', 'calendar'] as const)
      expect(await settingsConsentAuthority(slot).current()).toBeNull();
    expect(await receipts()).toEqual([]);
    expect(f.requests).toEqual([]);

    // The same save asks again and then counts whole.
    await f.confirm();
    await f.sheet();
    await f.allow();
    await waitFor(() => expect(committed).toHaveBeenCalledTimes(1));
    expect(
      await settingsConsentAuthority('conversation').current(),
    ).not.toBeNull();
    expect(
      (await settingsConsentAuthority('calendar').current()) !== null,
    ).toBe(joined);
    expect(await receipts()).toHaveLength(1);
    await view.unmount();
  },
);

test.each(['consent', 'choice', 'overseas choice'] as const)(
  'a save whose %s cannot be stored opens no transfer that was blocked before it',
  async refused => {
    // Day sorting has a consent, blocked by the overseas choice alone.
    const claude = await f.connect('anthropic-api');
    const day = await f.choosePanel('diet', claude);
    await f.confirm();
    await f.sheet();
    await f.allow();
    await saved();
    await day.unmount();
    await unifiedConsentChoicesStore.choose({ overseasTransfer: false });
    expect(await f.sortDay()).toEqual([]);

    const gemini = await f.connect('gemini-api');
    const view = await f.choosePanel('menu', gemini);
    await f.confirm();
    await f.sheet();
    const full = new Error('Synthetic full disk');
    const failure =
      refused === 'consent'
        ? jest
            .spyOn(inferenceConsentReceipts, 'save')
            .mockRejectedValueOnce(full)
        : refused === 'choice'
          ? jest
              .spyOn(mealMenuClassificationModelStore, 'replaceOwned')
              .mockRejectedValueOnce(full)
          : jest
              .spyOn(unifiedConsentChoicesStore, 'choose')
              .mockRejectedValueOnce(full);
    const calls = failure.mock.calls.length;
    await f.allow();
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(failure.mock.calls.length).toBeGreaterThan(calls);
    await view.unmount();
    expect(await unifiedConsentChoicesStore.read()).toMatchObject({
      overseasTransfer: false,
    });
    await f.addMeal('refused-' + refused);
    expect(await f.sortDay()).toEqual([]);
    for (const trigger of ['registration', 'manual'] as const)
      expect(await f.findMenu('refused-' + refused, trigger)).not.toBe('ready');
    expect(f.requests).toEqual([]);

    // The same save again completes, and only then the earlier consent counts.
    const again = await f.choosePanel('menu', gemini);
    await f.confirm();
    await f.sheet();
    await f.allow();
    await saved();
    await again.unmount();
    expect(await f.sortDay()).toEqual([['synthetic-photo', 'food']]);
  },
);
