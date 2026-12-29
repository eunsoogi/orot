import { screen, waitFor } from '@testing-library/react-native';
import { unifiedConsentChoicesStore } from '../../storage/unifiedConsentChoices';
import { dietClassificationModelStore } from '../dietClassificationModel';
import type { mealPhotoSettingsFixture } from './mealPhotoSettingsFixture';
import type { MealPhotoVendor } from './mealPhotoVendorDouble';

/** The overseas row, then the conversation, menu photo and day photo consent of one
 * model, all given on its own sheet. */
export async function agreeToMealPhotos(
  f: Awaited<ReturnType<typeof mealPhotoSettingsFixture>>,
  vendor: MealPhotoVendor = 'anthropic-api',
) {
  await unifiedConsentChoicesStore.choose({ overseasTransfer: true });
  const option = await f.connect(vendor);
  await dietClassificationModelStore.save({
    providerId: option.provider.id,
    modelId: option.modelId,
  });
  const { view, saved } = await f.chooseConversation(option);
  await f.confirm();
  await f.sheet();
  // The row was already selected, so the sheet does not ask for it.
  expect(
    screen.queryByTestId('inference-disclosure-overseas-transfer-checkbox'),
  ).toBeNull();
  await f.allow();
  await waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
  await view.unmount();
  return option;
}
