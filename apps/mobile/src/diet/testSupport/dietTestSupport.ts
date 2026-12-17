import { DeviceEventEmitter } from 'react-native';
import type {
  CameraStatus,
  MealPhotoExportItem,
  MealPhotoImportResult,
  MealPhotoNative,
  MealPhotoStampRequest,
} from '../mealPhotoNative';
import type { PreparedMealPhoto } from '../mealRegistration';

/** Synthetic photos only: ids, hashes and times are made up for tests. */
let counter = 0;
export function nextPhotoId(): string {
  counter += 1;
  return `00000000-0000-4000-9000-${String(counter).padStart(12, '0')}`;
}

export const hashOf = (digit: string) => `sha256:${digit.repeat(64)}`;

export function storedResult(
  digit: string,
  capturedLocalDateTime: string | null = '2026-12-07T12:34:10',
): Extract<MealPhotoImportResult, { status: 'stored' }> {
  return {
    status: 'stored',
    id: nextPhotoId(),
    contentHash: hashOf(digit),
    width: 2048,
    height: 1536,
    capturedLocalDateTime,
    capturedOffsetMinutes: 540,
  };
}

export function preparedPhoto(
  digit: string,
  capturedAt = '2026-12-07T03:34:10.000Z',
): PreparedMealPhoto {
  return {
    id: nextPhotoId(),
    contentHash: hashOf(digit),
    assetLocalId: null,
    width: 2048,
    height: 1536,
    capturedAt,
    utcOffsetMinutes: 540,
    timeSource: 'exif',
  };
}

/**
 * An in-memory stand-in for the native photo store. `files` holds stored ids,
 * `hidden` holds ids staged for deletion.
 */
export function fakeNative(
  overrides: Partial<MealPhotoNative> & { camera?: CameraStatus } = {},
) {
  const files = new Set<string>();
  const hidden = new Set<string>();
  /** Stamp key last drawn per photo id. */
  const stamps = new Map<string, string>();
  const queue: MealPhotoImportResult[][] = [];
  const keep = (results: MealPhotoImportResult[]) => {
    for (const result of results)
      if (result.status === 'stored') files.add(result.id);
    return results;
  };
  const native: MealPhotoNative = {
    dayPhotos: jest.fn(async () => ({ access: 'denied' as const })),
    dayPhoto: jest.fn(async () => null),
    extendDayAccess: jest.fn(async () => undefined),
    cameraStatus: jest.fn(async () => overrides.camera ?? 'authorized'),
    requestCameraAccess: jest.fn(async () => true),
    pickPhotos: jest.fn(async () => keep(queue.shift() ?? [])),
    capturePhoto: jest.fn(async () => keep(queue.shift() ?? [])),
    photoFiles: jest.fn(async (ids: readonly string[]) =>
      Object.fromEntries(
        ids
          .filter(id => files.has(id))
          .map(id => [
            id,
            { display: `file:///d/${id}`, thumbnail: `file:///t/${id}` },
          ]),
      ),
    ),
    addListener: jest.fn(),
    removeListeners: jest.fn(),
    prepareCardStamps: jest.fn(
      async (requests: readonly MealPhotoStampRequest[], batch: string) => {
        for (const { id } of requests) {
          const result = files.has(id)
            ? { status: 'ready', stamped: `file:///s/${id}.card-stamp.jpg` }
            : { status: 'missing' };
          DeviceEventEmitter.emit('MealPhotoCardStamp', { batch, id, result });
        }
      },
    ),
    ensureStampedPhotos: jest.fn(
      async (requests: readonly MealPhotoStampRequest[]) =>
        Object.fromEntries(
          requests.map(({ id, key }) => {
            if (!files.has(id)) return [id, { status: 'missing' as const }];
            stamps.set(id, key);
            return [
              id,
              { status: 'ready' as const, stamped: `file:///s/${id}` },
            ];
          }),
        ),
    ),
    exportStampedPhotos: jest.fn(
      async (items: readonly MealPhotoExportItem[]) => {
        const missing = items.filter(item => !files.has(item.id)).length;
        if (missing === items.length)
          throw Object.assign(new Error('missing'), {
            code: 'MEAL_PHOTO_MISSING',
          });
        return { status: 'completed' as const, missing };
      },
    ),
    cancelStampedPhotoExport: jest.fn(async () => undefined),
    discardPhotos: jest.fn(async (ids: readonly string[]) => {
      for (const id of ids) {
        files.delete(id);
        stamps.delete(id);
      }
    }),
    stagePhotoDeletion: jest.fn(async (ids: readonly string[]) => {
      for (const id of ids) if (files.delete(id)) hidden.add(id);
    }),
    restorePhotoDeletion: jest.fn(async (ids: readonly string[]) => {
      for (const id of ids) if (hidden.delete(id)) files.add(id);
    }),
    commitPhotoDeletion: jest.fn(async (ids: readonly string[]) => {
      for (const id of ids) hidden.delete(id);
    }),
    reconcilePhotoFiles: jest.fn(async (retained: readonly string[]) => {
      const keepIds = new Set(retained);
      for (const id of [...files]) if (!keepIds.has(id)) files.delete(id);
      for (const id of [...hidden])
        if (keepIds.has(id)) {
          hidden.delete(id);
          files.add(id);
        } else hidden.delete(id);
    }),
    ...overrides,
  };
  return {
    native,
    files,
    hidden,
    stamps,
    /** The next pick or capture returns these results. */
    enqueue: (...results: MealPhotoImportResult[][]) => queue.push(...results),
    /** Registers files as if a picker had stored them. */
    store: (...ids: string[]) => ids.forEach(id => files.add(id)),
  };
}
