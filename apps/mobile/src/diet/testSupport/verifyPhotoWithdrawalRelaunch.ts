import type { mealPhotoSettingsFixture } from './mealPhotoSettingsFixture';
import type { unifiedConsentChoicesStore } from '../../storage/unifiedConsentChoices';

// The caller reopens the real synthetic file and reloads application modules;
// its synthetic Keychain alone survives. No consent/service code is replaced.
type Counts = { day: number; registration: number; button: number };
type App = Awaited<ReturnType<typeof mealPhotoSettingsFixture>> & {
  agree(): Promise<unknown>;
  choices: typeof unifiedConsentChoicesStore;
  sent(): Promise<Counts>;
};
type Running = (
  filename: string,
  run: (app: App) => Promise<void>,
) => Promise<void>;
const none = { day: 0, registration: 0, button: 0 };
const all = { day: 1, registration: 1, button: 1 };
const menuOnly = { day: 0, registration: 0, button: 1 };
const failure = new Error('Synthetic consent storage fault');
const receipts = async (app: App) =>
  (
    await app.database.execute(
      'SELECT digest FROM inference_consent_receipts ORDER BY digest',
    )
  ).rows;
const reset = () =>
  require('../../storage/inferenceConsentStorage') as typeof import('../../storage/inferenceConsentStorage');
const mark = () =>
  require('../../storage/withdrawalMarks') as typeof import('../../storage/withdrawalMarks');

async function withdrawWithFailure(
  app: App,
  mode: 'receipts' | 'all-database-writes',
) {
  const { resetInferenceConsentReceipts, inferenceConsentReceipts } = reset();
  // In the second case every SQLite transaction during the withdrawal fails,
  // while the real synthetic Keychain writes succeed. Restore just the injected fault.
  const fault =
    mode === 'receipts'
      ? jest
          .spyOn(inferenceConsentReceipts, 'clear')
          .mockRejectedValueOnce(failure)
      : jest.spyOn(app.database, 'transaction').mockRejectedValue(failure);
  try {
    await expect(resetInferenceConsentReceipts()).rejects.toBe(failure);
    expect(fault).toHaveBeenCalled();
  } finally {
    // `clear` was already the fixture's delegate to the real store. Its one-shot
    // rejection is spent, so restoring it would remove that delegate too.
    if (mode === 'all-database-writes') fault.mockRestore();
  }
  expect(await mark().withdrawalUnfinished('transfers')).toBe(true);
}

/** The selected day model is temporarily unreadable when a menu model is
 * saved. The real unified sheet names only actual available photo recipients;
 * after recovery the untouched day selection has never been reapproved. */
async function approveOnlyMenu(app: App) {
  const { dietClassificationModelStore } =
    require('../dietClassificationModel') as typeof import('../dietClassificationModel');
  const { waitFor } =
    require('@testing-library/react-native') as typeof import('@testing-library/react-native');
  const { dayText, menuText } =
    require('./mealPhotoConsentTexts') as typeof import('./mealPhotoConsentTexts');
  const earlierDay = await dietClassificationModelStore.loadStrict();
  expect(earlierDay).not.toBeNull();
  const unavailable = jest
    .spyOn(dietClassificationModelStore, 'loadStrict')
    .mockRejectedValue(failure);
  const panel = await app.choosePanel(
    'menu',
    await app.connect('anthropic-api'),
  );
  try {
    await app.confirm();
    const text = await app.shownText();
    expect(text).toContain(menuText('Anthropic API', 'Claude Meal'));
    expect(text).not.toContain(dayText('Anthropic API', 'Claude Meal'));
    expect(app.requests).toEqual([]);
    await app.allow();
    await waitFor(() =>
      expect(panel.queryByTestId('provider-selection-confirm')).toBeNull(),
    );
    expect(await mark().withdrawalUnfinished('transfers')).toBe(false);
    expect(await receipts(app)).toHaveLength(1);
  } finally {
    unavailable.mockRestore();
    await panel.unmount();
  }
  expect(await dietClassificationModelStore.loadStrict()).toEqual(earlierDay);
}

export async function verifyFailedPhotoWithdrawalRelaunch(
  filename: string,
  running: Running,
  failureMode: 'receipts' | 'all-database-writes',
) {
  await running(filename, async app => {
    await app.agree();
    expect(await app.sent()).toEqual(all);
    const original = await receipts(app);
    expect(original).toHaveLength(2);
    await withdrawWithFailure(app, failureMode);
    expect(await receipts(app)).toEqual(original);
    expect(await app.sent()).toEqual(none);
  });
  await running(filename, async app => {
    expect(await mark().withdrawalUnfinished('transfers')).toBe(true);
    expect(await app.sent()).toEqual(none);
    // Reselecting the separate overseas row does not grant any photo scope.
    await app.choices.choose({ overseasTransfer: true });
    expect(await app.sent()).toEqual(none);
    app.requests.length = 0;
    await approveOnlyMenu(app);
    expect(await app.sent()).toEqual(menuOnly);
  });
  await running(filename, async app => {
    expect(await app.sent()).toEqual(menuOnly);
    // Automatic menu sending does not come back merely with consent.
    await app.setting.write(true);
    expect(await app.sent()).toEqual({ ...menuOnly, registration: 1 });
    await reset().resetInferenceConsentReceipts();
    expect(await app.sent()).toEqual(none);
  });
  await running(filename, async app => {
    expect(await app.sent()).toEqual(none);
    expect(await receipts(app)).toEqual([]);
  });
}

export async function verifyKeptPhotoConsentRelaunch(
  filename: string,
  running: Running,
) {
  await running(filename, async app => {
    await app.agree();
    expect(await app.sent()).toEqual(all);
  });
  await running(filename, async app => {
    const original = await receipts(app);
    expect(original).toHaveLength(2);
    const Keychain =
      require('../../storage/deviceKeychain') as typeof import('../../storage/deviceKeychain');
    const read = jest.mocked(Keychain.getGenericPassword);
    const working = read.getMockImplementation()!;
    read.mockImplementation(async options => {
      // Only the withdrawal mark is inaccessible. Account/model credentials
      // and all original receipt rows remain available.
      if (options?.service?.endsWith('consent-withdrawal.v1.transfers'))
        throw failure;
      return working(options);
    });
    try {
      expect(await app.sent()).toEqual(none);
      expect(await receipts(app)).toEqual(original);
    } finally {
      read.mockImplementation(working);
    }
    expect(await app.sent()).toEqual(all);
    expect(await receipts(app)).toEqual(original);
  });
}
