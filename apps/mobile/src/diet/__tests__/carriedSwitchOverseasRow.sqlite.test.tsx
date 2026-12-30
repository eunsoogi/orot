import { mealPhotoSettingsFixture } from '../testSupport/mealPhotoSettingsFixture';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { isMealRecordSharingOn } from '../../agent/execution/mealRecordSharing';
import { useUnifiedConsentChoices } from '../../agent/execution/useUnifiedConsentChoices';
import { setupMealRecordSharing } from '../../storage/mealRecordSharingStorage';
import { unifiedConsentChoicesStore } from '../../storage/unifiedConsentChoices';
import { agreeToMealPhotos } from '../testSupport/agreeToMealPhotos';

// The real stored row, not the shared "already selected" setup.
jest.mock('../../agent/execution/overseasTransferSelection', () =>
  jest.requireActual('../../agent/execution/overseasTransferSelection'),
);

type Fixture = Awaited<ReturnType<typeof mealPhotoSettingsFixture>>;
type Option = Awaited<ReturnType<typeof agreeToMealPhotos>>;
let f: Fixture;
beforeEach(async () => {
  f = await mealPhotoSettingsFixture();
  await f.reset();
});
afterEach(() => f.end());

test.each<[string, (option: Option) => Promise<unknown>]>([
  [
    'the consent of a model settings save',
    async option => {
      const { view, saved } = await f.chooseConversation(option);
      await f.confirm();
      await f.allow();
      await waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
      await view.unmount();
    },
  ],
  [
    'the row of the consent settings',
    async () => {
      const { result, unmount } = await renderHook(useUnifiedConsentChoices);
      await waitFor(() => expect(result.current.status).toBe('ready'));
      await act(() => result.current.choose('overseasTransfer', true));
      await unmount();
    },
  ],
])(
  'an earlier switch that the overseas row kept back is not turned on by %s',
  async (_name, select) => {
    const option = await agreeToMealPhotos(f);
    await unifiedConsentChoicesStore.choose({ overseasTransfer: false });
    // The earlier app had no record of the switch besides its consent.
    await f.database.execute('DROP TABLE meal_record_sharing');
    await f.database.transaction(setupMealRecordSharing);
    const consent = await f.grants.read('conversation', 'model');

    await select(option);
    expect(await unifiedConsentChoicesStore.read()).toMatchObject({
      overseasTransfer: true,
    });
    // The same consent counts again; only the switch says no.
    expect(await f.grants.read('conversation', 'model')).toEqual(consent);
    expect(await isMealRecordSharingOn()).toBe(false);
  },
);
