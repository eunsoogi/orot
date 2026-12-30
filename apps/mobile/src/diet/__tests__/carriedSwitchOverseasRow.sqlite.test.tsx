import { mealPhotoSettingsFixture } from '../testSupport/mealPhotoSettingsFixture';
import { waitFor } from '@testing-library/react-native';
import { isMealRecordSharingOn } from '../../agent/execution/mealRecordSharing';
import { setupMealRecordSharing } from '../../storage/mealRecordSharingStorage';
import { unifiedConsentChoicesStore } from '../../storage/unifiedConsentChoices';
import { agreeToMealPhotos } from '../testSupport/agreeToMealPhotos';

// The real stored row, not the shared "already selected" setup.
jest.mock('../../agent/execution/overseasTransferSelection', () =>
  jest.requireActual('../../agent/execution/overseasTransferSelection'),
);

let f: Awaited<ReturnType<typeof mealPhotoSettingsFixture>>;
beforeEach(async () => {
  f = await mealPhotoSettingsFixture();
  await f.reset();
});
afterEach(() => f.end());

test('an earlier switch that the overseas choice kept back is not turned on by the consent of a save', async () => {
  const option = await agreeToMealPhotos(f);
  await unifiedConsentChoicesStore.choose({ overseasTransfer: false });
  // The earlier app had no record of the switch besides its consent.
  await f.database.execute('DROP TABLE meal_record_sharing');
  await f.database.transaction(setupMealRecordSharing);
  const consent = await f.grants.read('conversation', 'model');

  const { view, saved } = await f.chooseConversation(option);
  await f.confirm();
  await f.allow();
  await waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
  await view.unmount();
  expect(await unifiedConsentChoicesStore.read()).toEqual({
    overseasTransfer: true,
  });
  // The same consent counts again; only the switch says no.
  expect(await f.grants.read('conversation', 'model')).toEqual(consent);
  expect(await isMealRecordSharingOn()).toBe(false);
});
