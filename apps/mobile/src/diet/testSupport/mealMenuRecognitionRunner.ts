import type { ConversationPhotoReply } from '../../aiFeatures/integration/conversationModelPhotoInput';
import {
  runMealMenuRecognition,
  type MealMenuRecognitionInput,
} from '../mealMenuRecognition';
import {
  lookupNow,
  type fakePhotoInput,
  type lookupFixture,
} from './mealMenuRecognitionTestSupport';

export const text = (value: string): ConversationPhotoReply => ({
  status: 'text',
  text: value,
});

/** Resolve the fresh store created by this test's beforeEach, even on retries. */
export function mealRecognitionRunner(
  current: () => Awaited<ReturnType<typeof lookupFixture>>,
) {
  return async function run(
    photo: ReturnType<typeof fakePhotoInput>,
    mealIds: string[],
    overrides: Partial<MealMenuRecognitionInput> = {},
  ) {
    const f = current();
    return runMealMenuRecognition({
      mealIds,
      photoInput: photo.input,
      consent: f.consent,
      store: f.store,
      photos: f.photoSource,
      signal: new AbortController().signal,
      isCurrent: () => true,
      now: () => lookupNow,
      ...overrides,
    });
  };
}
