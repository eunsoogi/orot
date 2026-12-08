import { NativeModules } from 'react-native';

/**
 * Typed access to the native meal photo module (`MealPhotoModule.swift`).
 *
 * Native code renders each original into protected files and returns only the photo id,
 * content hash, stored size, and raw capture-time fields. Files without a database row are
 * removed by `reconcilePhotoFiles`, so a failed save never leaves photos behind for long.
 */
export type MealPhotoImportFailure =
  | 'unsupported'
  | 'too_large'
  | 'protection_unavailable'
  | 'storage_full'
  | 'failed';

export type MealPhotoImportResult =
  | {
      readonly status: 'stored';
      readonly id: string;
      readonly contentHash: string;
      readonly width: number;
      readonly height: number;
      /** EXIF `DateTimeOriginal` as local wall time `YYYY-MM-DDTHH:mm:ss`. */
      readonly capturedLocalDateTime: string | null;
      readonly capturedOffsetMinutes: number | null;
    }
  | { readonly status: 'failed'; readonly reason: MealPhotoImportFailure };

export type CameraStatus =
  'unavailable' | 'notDetermined' | 'authorized' | 'denied' | 'restricted';

export interface MealPhotoFiles {
  readonly display: string;
  readonly thumbnail: string;
}

export interface MealPhotoNative {
  cameraStatus(): Promise<CameraStatus>;
  requestCameraAccess(): Promise<boolean>;
  pickPhotos(limit: number): Promise<MealPhotoImportResult[]>;
  capturePhoto(): Promise<MealPhotoImportResult[]>;
  photoFiles(ids: readonly string[]): Promise<Record<string, MealPhotoFiles>>;
  discardPhotos(ids: readonly string[]): Promise<void>;
  stagePhotoDeletion(ids: readonly string[]): Promise<void>;
  restorePhotoDeletion(ids: readonly string[]): Promise<void>;
  commitPhotoDeletion(ids: readonly string[]): Promise<void>;
  reconcilePhotoFiles(retainedIds: readonly string[]): Promise<void>;
}

/** Native error codes that map to their own screen states. */
export type MealPhotoErrorCode =
  | 'MEAL_PHOTO_PROTECTION_UNAVAILABLE'
  | 'MEAL_PHOTO_STORAGE_FULL'
  | 'MEAL_PHOTO_MISSING'
  | 'MEAL_PHOTO_UNAVAILABLE'
  | 'MEAL_PHOTO_FAILED';

export function mealPhotoErrorCode(error: unknown): MealPhotoErrorCode {
  const code = (error as { code?: unknown } | null)?.code;
  switch (code) {
    case 'MEAL_PHOTO_PROTECTION_UNAVAILABLE':
    case 'MEAL_PHOTO_STORAGE_FULL':
    case 'MEAL_PHOTO_MISSING':
    case 'MEAL_PHOTO_UNAVAILABLE':
      return code;
    default:
      return 'MEAL_PHOTO_FAILED';
  }
}

export function mealPhotoNative(): MealPhotoNative {
  const module = NativeModules.MealPhotoModule as MealPhotoNative | undefined;
  if (!module) {
    throw Object.assign(new Error('The meal photo module is unavailable.'), {
      code: 'MEAL_PHOTO_UNAVAILABLE',
    });
  }
  return module;
}
