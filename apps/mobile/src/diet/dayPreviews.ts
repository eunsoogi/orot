import type { InterruptibleRun } from './interruptibleRun';
import { mealPhotoNative, type DayPhoto } from './mealPhotoNative';

const DAY_PREVIEW_CHUNK_SIZE = 12;
const DAY_PREVIEW_FALLBACK_CONCURRENCY = 4;

/** Loads 512px previews via batched native calls when available, or bounded `dayPhoto` fallback. */
export async function loadDayPreviews(
  ids: readonly string[],
  day: string,
  signal: AbortSignal,
  run: InterruptibleRun,
): Promise<DayPhoto[]> {
  if (signal.aborted) throw new Error('Cancelled');
  const native = mealPhotoNative();
  if (typeof native.dayPhotoPreviews === 'function') {
    const photos: DayPhoto[] = [];
    const onAbort = () => {
      native.cancelDayPhotoPreviews?.().catch(() => {});
    };
    signal.addEventListener('abort', onAbort, { once: true });
    try {
      for (let i = 0; i < ids.length; i += DAY_PREVIEW_CHUNK_SIZE) {
        if (signal.aborted) throw new Error('Cancelled');
        const chunk = ids.slice(i, i + DAY_PREVIEW_CHUNK_SIZE);
        const batch = await run(
          () => native.dayPhotoPreviews!(chunk, day).catch(() => []),
          found => found.filter(Boolean).length === chunk.length,
        );
        if (signal.aborted) throw new Error('Cancelled');
        photos.push(...batch.filter(Boolean));
      }
      return photos;
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
  }
  const ordered: Array<DayPhoto | null> = Array(ids.length).fill(null);
  let nextIndex = 0;
  const workers = Math.min(DAY_PREVIEW_FALLBACK_CONCURRENCY, ids.length);
  await Promise.all(
    Array.from({ length: workers }, async () => {
      while (!signal.aborted) {
        const index = nextIndex++;
        if (index >= ids.length) return;
        const photo = await run(
          () => native.dayPhoto(ids[index]!, day, null).catch(() => null),
          Boolean,
        );
        if (!signal.aborted) ordered[index] = photo;
      }
    }),
  );
  if (signal.aborted) throw new Error('Cancelled');
  return ordered.filter((photo): photo is DayPhoto => photo !== null);
}
