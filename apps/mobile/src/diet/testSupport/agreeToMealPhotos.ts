import { screen, waitFor } from '@testing-library/react-native';
import { unifiedConsentChoicesStore } from '../../storage/unifiedConsentChoices';
import {
  dietClassificationModelStore,
  dietClassificationOption,
} from '../dietClassificationModel';
import type { mealPhotoSettingsFixture } from './mealPhotoSettingsFixture';
import type { MealPhotoVendor } from './mealPhotoVendorDouble';

/** The overseas row, then the conversation, menu photo and (where the model serves it) day
 * photo consent of one model, all given on its own sheet. */
export async function agreeToMealPhotos(
  f: Awaited<ReturnType<typeof mealPhotoSettingsFixture>>,
  vendor: MealPhotoVendor = 'anthropic-api',
) {
  await unifiedConsentChoicesStore.choose({ overseasTransfer: true });
  const option = await f.connect(vendor);
  // Not every model that reads a menu photo can also sort the photos of a day.
  if (dietClassificationOption(option))
    await dietClassificationModelStore.save({
      providerId: option.provider.id,
      modelId: option.modelId,
    });
  const { view, saved } = await f.chooseConversation(option);
  await f.confirm();
  await f.sheet();
  // An earlier overseas choice does not stand for this new consent.
  expect(
    screen.getByTestId('inference-disclosure-overseas-transfer-checkbox').props
      .accessibilityState.checked,
  ).toBe(false);
  await f.allow();
  await waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
  await view.unmount();
  return option;
}
