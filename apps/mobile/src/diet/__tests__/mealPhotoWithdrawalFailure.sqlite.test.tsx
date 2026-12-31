import { mealPhotoSettingsFixture } from '../testSupport/mealPhotoSettingsFixture';
import { finishConsentReset } from '../../agent/execution/consentRevision';
import {
  inferenceConsentReceipts,
  resetInferenceConsentReceipts,
  withdrawOverseasTransfer,
} from '../../storage/inferenceConsentStorage';
import { settingsConsentAuthority } from '../../storage/settingsConsentAuthority';
import { unifiedConsentChoicesStore } from '../../storage/unifiedConsentChoices';
import { mealMenuAutoAnalysisStore } from '../mealMenuAutoAnalysisSetting';
import { mealRecordSharingStore } from '../../storage/mealRecordSharingStorage';
import { agreeToMealPhotos } from '../testSupport/agreeToMealPhotos';

// The gate reads its real store here, not the shared "already selected" setup.
jest.mock('../../agent/execution/overseasTransferSelection', () =>
  jest.requireActual('../../agent/execution/overseasTransferSelection'),
);

let f: Awaited<ReturnType<typeof mealPhotoSettingsFixture>>;
beforeAll(async () => {
  f = await mealPhotoSettingsFixture();
});
beforeEach(() => f.reset());
afterEach(() => finishConsentReset());
afterAll(() => f.end());

/** Makes one step of the next withdrawal fail once. The step itself is not run. */
const failing = {
  tombstone: () => once(settingsConsentAuthority('conversation'), 'revoke'),
  grants: () => once(f.grants, 'clear'),
  switch: () => once(mealMenuAutoAnalysisStore, 'write'),
  sharing: () => once(mealRecordSharingStore, 'write'),
  receipts: () => once(inferenceConsentReceipts, 'clear'),
};
type Step = keyof typeof failing;
function once<T extends object>(owner: T, name: keyof T) {
  jest.spyOn(owner, name as never).mockImplementationOnce((async () => {
    throw new Error('Synthetic storage failure');
  }) as never);
}

const cases: readonly (readonly Step[])[] = [
  ['tombstone'],
  ['grants'],
  ['switch'],
  ['sharing'],
  ['receipts'],
  ['tombstone', 'grants'],
];
test.each(cases.map(steps => [steps.join(' and '), steps] as const))(
  'a withdrawal that fails at the %s sends no photo and keeps the overseas choice',
  async (name, steps) => {
    await agreeToMealPhotos(f);
    const meal = 'failed-' + name.replaceAll(' ', '-');
    await f.addMeal(meal);
    // The consent is real: without a withdrawal a photo is sent.
    expect(await f.sortDay()).toHaveLength(1);
    expect(f.requests).toHaveLength(1);
    f.requests.length = 0;

    for (const step of steps) failing[step]();
    await expect(resetInferenceConsentReceipts()).rejects.toThrow(
      'Synthetic storage failure',
    );
    const attempt = async () => {
      expect(await f.sortDay()).toEqual([]);
      for (const trigger of ['registration', 'manual'] as const)
        expect(await f.findMenu(meal, trigger)).not.toBe('ready');
      expect(f.requests).toEqual([]);
    };
    await attempt();
    // A new process knows only what was stored, not the stop held in memory.
    finishConsentReset();
    await attempt();

    // Every other step was carried out.
    const failed = (step: Step) => steps.includes(step);
    expect((await unifiedConsentChoicesStore.read()).overseasTransfer).toBe(
      true,
    );
    if (!failed('tombstone'))
      expect(
        await settingsConsentAuthority('conversation').current(),
      ).toBeNull();
    if (!failed('grants'))
      expect(await f.grants.read('conversation')).toBeNull();
    const { rows } = await f.database.execute(
      'SELECT digest FROM inference_consent_receipts',
    );
    expect(rows.length > 0).toBe(failed('receipts'));

    // Clearing again finishes the withdrawal.
    await resetInferenceConsentReceipts();
    expect(await unifiedConsentChoicesStore.read()).toMatchObject({
      overseasTransfer: true,
    });
    await attempt();
    finishConsentReset();
    await attempt();
  },
);

test('an overseas withdrawal that fails sends no photo until it is stored', async () => {
  await agreeToMealPhotos(f);
  await f.addMeal('overseas-failed');
  const attempt = async () => {
    expect(await f.sortDay()).toEqual([]);
    for (const trigger of ['registration', 'manual'] as const)
      expect(await f.findMenu('overseas-failed', trigger)).toBe(
        'consent_required',
      );
    expect(f.requests).toEqual([]);
  };
  once(unifiedConsentChoicesStore, 'choose');
  await expect(withdrawOverseasTransfer()).rejects.toThrow(
    'Synthetic storage failure',
  );
  await attempt();
  // The stored choice still says yes after a relaunch; the withdrawal was started.
  finishConsentReset();
  expect((await unifiedConsentChoicesStore.read()).overseasTransfer).toBe(true);
  await attempt();
  await withdrawOverseasTransfer();
  await attempt();
  finishConsentReset();
  await attempt();
  expect(await f.grants.read('conversation')).not.toBeNull();
});
