import type { SelectedAiResolution } from '../../aiFeatures/integration/provider';
import { withDatabasePath } from '../../../test-support/withMigratedDatabase';
import { restoreFromBackup } from '../../backup/testSupport/plainSqliteBackup';
import {
  verifyFailedPhotoWithdrawalRelaunch,
  verifyKeptPhotoConsentRelaunch,
} from '../testSupport/verifyPhotoWithdrawalRelaunch';

// One device keeps its Keychain across launches; `mock` lets the factory use it.
let mockKeychain:
  | ReturnType<
      typeof import('../../../test-support/keychainMock').syntheticKeychain
    >
  | undefined;
jest.mock('../../../test-support/keychainMock', () => {
  const actual = jest.requireActual('../../../test-support/keychainMock');
  return {
    ...actual,
    syntheticKeychain: () => (mockKeychain ??= actual.syntheticKeychain()),
  };
});
// The gate reads its real store here, not the shared "already selected" setup.
jest.mock('../../agent/execution/overseasTransferSelection', () =>
  jest.requireActual('../../agent/execution/overseasTransferSelection'),
);
const { copyFileSync } = require('node:fs') as {
  copyFileSync(from: string, to: string): void;
};

// Each launch loads the testing library again inside a test, where it cannot add hooks.
declare const process: { env: Record<string, string> };
process.env.RNTL_SKIP_AUTO_CLEANUP = 'true';

let meals = 0;
/** A new process: every module loads again, the file and the Keychain stay. */
async function launch(filename: string) {
  jest.resetModules();
  const { mealPhotoSettingsFixture } =
    require('../testSupport/mealPhotoSettingsFixture') as typeof import('../testSupport/mealPhotoSettingsFixture');
  const { agreeToMealPhotos } =
    require('../testSupport/agreeToMealPhotos') as typeof import('../testSupport/agreeToMealPhotos');
  const { unifiedConsentChoicesStore } =
    require('../../storage/unifiedConsentChoices') as typeof import('../../storage/unifiedConsentChoices');
  const f = await mealPhotoSettingsFixture(filename);
  const count = async (work: () => Promise<unknown>) => {
    const before = f.requests.length;
    await work();
    return f.requests.length - before;
  };
  return {
    ...f,
    agree: () => agreeToMealPhotos(f),
    choices: unifiedConsentChoicesStore,
    /** What each way to send a meal photo puts on the network. */
    async sent() {
      const add = async () => {
        const id = `meal-${(meals += 1)}`;
        await f.addMeal(id);
        return id;
      };
      return {
        day: await count(() => f.sortDay()),
        registration: await count(async () =>
          f.findMenu(await add(), 'registration'),
        ),
        button: await count(async () => f.findMenu(await add(), 'manual')),
      };
    },
  };
}
type App = Awaited<ReturnType<typeof launch>>;
async function running<T>(filename: string, run: (app: App) => Promise<T>) {
  const app = await launch(filename);
  try {
    return await run(app);
  } finally {
    app.end();
  }
}
const none = { day: 0, registration: 0, button: 0 };

beforeEach(() => {
  mockKeychain?.items.clear();
});

test.each([
  ['the same iPhone after a withdrawal', 'withdrawn'],
  ['the same iPhone without a withdrawal', 'kept'],
  ['another iPhone with the same models', 'other'],
] as const)(
  'a restore on %s sends no meal photo until each consent is given again',
  async (_name, device) => {
    await withDatabasePath(true, async filename => {
      const backup = `${filename}.backup`;
      await running(filename, async app => {
        await app.agree();
        expect(await app.sent()).toEqual({
          day: 1,
          registration: 1,
          button: 1,
        });
      });
      copyFileSync(filename, backup);
      if (device === 'withdrawn')
        await running(filename, async app => {
          const { resetInferenceConsentReceipts } =
            require('../../storage/inferenceConsentStorage') as typeof import('../../storage/inferenceConsentStorage');
          await resetInferenceConsentReceipts();
          expect(await app.sent()).toEqual(none);
        });
      if (device === 'other')
        for (const service of [...mockKeychain!.items.keys()])
          if (service.includes('consent-authority'))
            mockKeychain!.items.delete(service);
      const { placed } = await restoreFromBackup(backup);

      // The first open after the restore, then a restart.
      for (let open = 0; open < 2; open += 1)
        await running(placed, async app => {
          expect(await app.sent()).toEqual(none);
          expect(await app.choices.read()).toMatchObject({
            overseasTransfer: false,
          });
          expect(await app.ports.automatic()).toBe(false);
        });
      await running(placed, async app => {
        await app.choices.choose({ overseasTransfer: true });
        expect(await app.sent()).toEqual(none);
        await app.agree();
        // The automatic analysis stays off until the person turns it on.
        expect(await app.sent()).toEqual({
          day: 1,
          registration: 0,
          button: 1,
        });
        await app.setting.write(true);
        expect(await app.sent()).toEqual({
          day: 1,
          registration: 1,
          button: 1,
        });
      });
    });
  },
);

test('a Private Cloud Compute consent, which names no device, does not come back', async () => {
  await withDatabasePath(true, async filename => {
    const requests = (file: string, agreed: boolean) =>
      running(file, async app => {
        const { appleImageInputFixture } =
          require('../../providers/apple/testSupport/appleImageInputFixture') as typeof import('../../providers/apple/testSupport/appleImageInputFixture');
        const { syntheticDirectJPEG } =
          require('../../aiFeatures/integration/testSupport/directPhotoSendFixture') as typeof import('../../aiFeatures/integration/testSupport/directPhotoSendFixture');
        const { createDietMenuAnalysisPorts } =
          require('../dietMenuAnalysisPorts') as typeof import('../dietMenuAnalysisPorts');
        const { localMealMenuRecognitionConsent } =
          require('../mealMenuRecognitionConsent') as typeof import('../mealMenuRecognitionConsent');
        const apple = appleImageInputFixture();
        const selected = apple.privateCloud as Extract<
          SelectedAiResolution,
          { status: 'ready' }
        >;
        const consent = localMealMenuRecognitionConsent();
        await app.choices.choose({ overseasTransfer: true });
        if (agreed)
          await consent.grant({
            providerId: selected.provider.id,
            modelId: selected.modelId,
            recipient: selected.recipient,
            destination: 'remote',
          });
        const ports = createDietMenuAnalysisPorts({
          resolveSelected: async () => selected,
          setting: app.setting,
          consent,
          store: app.store,
          photos: {
            cleanPhotos: async ids => ids.map(() => syntheticDirectJPEG),
          },
          fence: () => () => true,
          subscribeModel: () => () => undefined,
        });
        const id = `meal-${(meals += 1)}`;
        await app.addMeal(id);
        const gate = await ports.check('manual');
        if ('input' in gate)
          await ports.run({
            mealIds: [id],
            photoInput: gate.input,
            signal: new AbortController().signal,
          });
        return apple.requests.length;
      });
    expect(await requests(filename, true)).toBe(1);
    mockKeychain!.items.clear();
    const { placed } = await restoreFromBackup(filename);
    expect(await requests(placed, false)).toBe(0);
    expect(await requests(placed, true)).toBe(1);
  });
});

test.each(['receipts', 'all-database-writes'] as const)(
  'a failed withdrawal (%s) stays refused across actual relaunch and feature-specific reapproval',
  async failure => {
    await withDatabasePath(true, filename =>
      verifyFailedPhotoWithdrawalRelaunch(filename, running, failure),
    );
  },
);

test('an unwithdrawn photo consent survives a relaunch and an unreadable withdrawal marker grants nothing', async () => {
  await withDatabasePath(true, filename =>
    verifyKeptPhotoConsentRelaunch(filename, running),
  );
});
