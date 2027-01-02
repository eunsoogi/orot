import { NativeEventEmitter } from 'react-native';
import type {
  MealPhotoNative,
  MealPhotoStampRequest,
  MealPhotoStampResult,
} from './mealPhotoNative';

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
