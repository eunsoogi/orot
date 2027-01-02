import { t } from '../i18n';
import {
  mealPhotoErrorCode,
  type MealPhotoImportFailure,
} from './mealPhotoNative';

/** Copy for a failed import or file operation (SPEC 10.1). */
export function importFailureMessage(reason: MealPhotoImportFailure): string {
  switch (reason) {
    case 'read_failed':
      return t('diet.day.downloadFailed');
    case 'unsupported':
      return t('diet.error.unsupported');
    case 'too_large':
      return t('diet.error.tooLarge');
    case 'protection_unavailable':
      return t('diet.error.locked');
    case 'storage_full':
      return t('diet.error.storageFull');
    default:
      return t('diet.error.saveFailed');
  }
}

export function dietErrorMessage(error: unknown): string {
  switch (mealPhotoErrorCode(error)) {
    case 'MEAL_PHOTO_PROTECTION_UNAVAILABLE':
      return t('diet.error.locked');
    case 'MEAL_PHOTO_STORAGE_FULL':
      return t('diet.error.storageFull');
    case 'MEAL_PHOTO_UNAVAILABLE':
      return t('diet.error.unavailable');
    default:
      switch ((error as Error | null)?.name) {
        case 'MealPhotoAlreadyRegisteredError':
          return t('diet.alreadyRegistered');
        default:
          return t('diet.error.saveFailed');
      }
  }
}
