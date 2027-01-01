import { NativeEventEmitter } from 'react-native';
import { optionalNativeModule } from '../native/requireNativeModule';

/**
 * Typed access to the native meal photo module (`MealPhotoModule.swift`).
 *
 * Native code renders each original into protected files and returns only the photo id,
 * content hash, stored size, and raw capture-time fields. Files without a database row are
 * removed by `reconcilePhotoFiles`, so a failed save never leaves photos behind for long.
 */
export type MealPhotoImportFailure =
  | 'unsupported'
  | 'read_failed'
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
  | {
      readonly status: 'failed';
      readonly reason: MealPhotoImportFailure;
      readonly retryId?: string;
      readonly position?: number;
    };

export type CameraStatus =
  'unavailable' | 'notDetermined' | 'authorized' | 'denied' | 'restricted';

export interface MealPhotoFiles {
  readonly display: string;
  readonly thumbnail: string;
}

/**
 * One stamped-copy request: the photo id, its two-line capture/import mark, and the opaque key that
 * names what the text was made from (see `mealPhotoStamps.ts`). Native code keeps the key with
 * the stamped file and only returns a stamped copy whose key matches.
 */
export interface MealPhotoStampRequest {
  readonly id: string;
  readonly text: string;
  readonly key: string;
}

/** Per photo: the stamped file URL, an absent display copy, or a closed failure reason. */
export type MealPhotoStampResult =
  | { readonly status: 'ready'; readonly stamped: string }
  | { readonly status: 'missing' }
  | { readonly status: 'failed'; readonly reason: MealPhotoImportFailure };

/** One exported file: a stamped copy request plus its unique `orot-meal-…jpg` name. */
export interface MealPhotoExportItem extends MealPhotoStampRequest {
  readonly name: string;
}

/**
 * The share sheet closed: `completed` when the person chose a destination. `missing` counts
 * photos left out because their files are gone.
 */
export interface MealPhotoExportResult {
  readonly status: 'completed' | 'cancelled';
  readonly missing: number;
}

export interface DayPhoto {
  readonly revision?: string;
  assetLocalId: string;
  assetAt: string;
  jpeg: string;
  contentHash: string;
}

export interface MealPhotoNative {
  invalidateCardDecodes?(): void;
  addListener?(event: string): void;
  removeListeners?(count: number): void;
  prepareCardStamps?(
    requests: readonly MealPhotoStampRequest[],
    batch: string,
  ): Promise<void>;
  dayPhotos(day: string): Promise<{
    access: 'denied' | 'restricted' | 'limited' | 'full';
    ids?: string[];
    more?: boolean;
  }>;
  extendDayAccess(): Promise<void>;
  dayPhoto(id: string, day: string, saveHash: null): Promise<DayPhoto | null>;
  dayPhoto(
    id: string,
    day: string,
    saveHash: string,
  ): Promise<MealPhotoImportResult | null>;
  /**
   * Prepares 512px metadata-free classification previews for a batch of asset IDs
   * on a bounded concurrent native queue, preserving input order and omitting
   * assets that cannot be read.
   */
  dayPhotoPreviews?(ids: readonly string[], day: string): Promise<DayPhoto[]>;
  /** Cancels any in-flight `dayPhotoPreviews` native batch preparation. */
  cancelDayPhotoPreviews?(): Promise<void>;
  cameraStatus(): Promise<CameraStatus>;
  requestCameraAccess(): Promise<boolean>;
  pickPhotos(): Promise<MealPhotoImportResult[]>;
  /** Opaque, live picker handles; never stored or resolved through PhotoKit. */
  retryPickedPhotos?(ids: readonly string[]): Promise<MealPhotoImportResult[]>;
  releasePickedPhotos?(ids: readonly string[]): Promise<void>;
  capturePhoto(): Promise<MealPhotoImportResult[]>;
  photoFiles(ids: readonly string[]): Promise<Record<string, MealPhotoFiles>>;
  /** On-device comparison of protected clean display copies; never opens Photos or uploads. */
  matchMealPhotoExamples?(
    queryId: string,
    exampleIds: readonly string[],
  ): Promise<ReadonlyArray<{ id: string; distance: number }>>;
  /** Draws missing or stale stamped copies from the clean display copies. */
  ensureStampedPhotos(
    requests: readonly MealPhotoStampRequest[],
  ): Promise<Record<string, MealPhotoStampResult>>;
  /**
   * Draws any missing stamped copies, copies them under their names into a protected temporary
   * folder and opens the share sheet next to the view with `anchor` as its testID. Any photo
   * that cannot be stamped stops the export before the sheet opens.
   */
  exportStampedPhotos(
    items: readonly MealPhotoExportItem[],
    anchor: string | null,
  ): Promise<MealPhotoExportResult>;
  /** Stops an export that is still preparing, for example when the app leaves the foreground. */
  cancelStampedPhotoExport(): Promise<void>;
  discardPhotos(ids: readonly string[]): Promise<void>;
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
  const module = optionalNativeModule<MealPhotoNative>('MealPhotoModule');
  if (!module) {
    throw Object.assign(new Error('The meal photo module is unavailable.'), {
      code: 'MEAL_PHOTO_UNAVAILABLE',
    });
  }
  return module;
}

export function invalidateMealPhotoCardDecodes() {
  optionalNativeModule<MealPhotoNative>(
    'MealPhotoModule',
  )?.invalidateCardDecodes?.();
}

function cardStampResult(value: unknown): MealPhotoStampResult | undefined {
  if (!value || typeof value !== 'object' || !('status' in value)) return;
  switch (value.status) {
    case 'ready':
      if (
        'stamped' in value &&
        typeof value.stamped === 'string' &&
        value.stamped.startsWith('file://') &&
        value.stamped.length > 'file://'.length
      )
        return { status: 'ready', stamped: value.stamped };
      return;
    case 'missing':
      return { status: 'missing' };
    case 'failed':
      if (!('reason' in value)) return;
      switch (value.reason) {
        case 'unsupported':
        case 'too_large':
        case 'protection_unavailable':
        case 'storage_full':
        case 'failed':
          return { status: 'failed', reason: value.reason };
      }
  }
}

const cardStampEvent = 'MealPhotoCardStamp';
let cardStampRequest = 0;

/** One bridge call; individual results arrive before the batch finishes.
 * A failed/unavailable native card path never falls back to a full stamp. */
export async function prepareMealPhotoCardStamps(
  native: MealPhotoNative,
  requests: readonly MealPhotoStampRequest[],
  onResult: (id: string, result: MealPhotoStampResult) => void,
) {
  if (
    !native.prepareCardStamps ||
    !native.addListener ||
    !native.removeListeners
  )
    return;
  const batch = String(++cardStampRequest);
  const requested = new Set(requests.map(({ id }) => id));
  const subscription = new NativeEventEmitter({
    addListener: native.addListener.bind(native),
    removeListeners: native.removeListeners.bind(native),
  }).addListener(cardStampEvent, (event: unknown) => {
    if (
      !event ||
      typeof event !== 'object' ||
      !('batch' in event) ||
      event.batch !== batch ||
      !('id' in event) ||
      typeof event.id !== 'string' ||
      !('result' in event)
    )
      return;
    const result = cardStampResult(event.result);
    if (result && requested.delete(event.id)) onResult(event.id, result);
  });
  try {
    await native.prepareCardStamps(requests, batch);
  } finally {
    subscription.remove();
  }
}
