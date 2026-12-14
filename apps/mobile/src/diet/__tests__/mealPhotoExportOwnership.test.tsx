import { act, renderHook } from '@testing-library/react-native';
import type { StoredMeal } from '@orot/storage';
import { acknowledgeMealExport } from '../dietExportAcknowledgement';
import { mealExportChoice } from '../mealPhotoExport';
import { mealPhotoNative } from '../mealPhotoNative';
import { useMealPhotoExport } from '../useMealPhotoExport';

jest.mock('../dietExportAcknowledgement', () => ({
  acknowledgeMealExport: jest.fn(async () => true),
}));
jest.mock('../mealPhotoNative', () => ({ mealPhotoNative: jest.fn() }));

const stored = {
  meal: {
    id: 'synthetic-meal',
    occurredAt: '2026-12-13T03:10:00Z',
    utcOffsetMinutes: 540,
  },
  photos: [
    {
      id: 'synthetic-photo',
      capturedAt: '2026-12-13T03:10:00Z',
      utcOffsetMinutes: 540,
      timeSource: 'exif',
    },
  ],
} as unknown as StoredMeal;

test.each(['before-wire', 'native-queued', 'current'] as const)(
  'only the exact live export may publish synthetic bytes: %s',
  async mode => {
    let owned = true;
    let retired: (() => void) | undefined;
    const dispatch = Promise.withResolvers<void>();
    const stamped = Promise.withResolvers<void>();
    const tail = Promise.withResolvers<void>();
    const share = jest.fn();
    let revoked = false;
    const ensureStampedPhotos = jest.fn(async () => {
      dispatch.resolve();
      await stamped.promise;
      return {};
    });
    const enteredNative = Promise.withResolvers<void>();
    const exportStampedPhotos = jest.fn(async () => {
      enteredNative.resolve();
      await tail.promise;
      // Synthetic native presentation port applies the request's cancellation at the last boundary.
      if (!revoked) share('synthetic JPEG bytes');
      return { status: revoked ? 'cancelled' : 'completed', missing: 0 };
    });
    const cancelStampedPhotoExport = jest.fn(async () => {
      revoked = true;
    });
    jest.mocked(mealPhotoNative).mockReturnValue({
      ensureStampedPhotos,
      exportStampedPhotos,
      cancelStampedPhotoExport,
    } as unknown as ReturnType<typeof mealPhotoNative>);
    jest.mocked(acknowledgeMealExport).mockResolvedValue(true);
    const finished = jest.fn();
    const hook = await renderHook(() => useMealPhotoExport(jest.fn()));
    let run!: ReturnType<typeof hook.result.current.run>;
    const lose = () => {
      owned = false;
      retired?.();
    };
    await act(async () => {
      run = hook.result.current.run(
        [mealExportChoice(stored, null)],
        'diet-export-execute',
        finished,
        () => owned,
        listener => {
          retired = listener;
          return () => {
            retired = undefined;
          };
        },
      );
      await dispatch.promise;
    });
    if (mode === 'before-wire') {
      await act(async () => {
        lose();
        stamped.resolve();
        expect(await run).toBe('cancelled');
      });
      expect(exportStampedPhotos).not.toHaveBeenCalled();
      expect(cancelStampedPhotoExport).not.toHaveBeenCalled();
    } else {
      await act(async () => {
        stamped.resolve();
        await enteredNative.promise;
      });
      await act(async () => {
        if (mode === 'native-queued') lose();
        tail.resolve();
        expect(await run).toBe(
          mode === 'native-queued' ? 'cancelled' : 'completed',
        );
      });
      expect(cancelStampedPhotoExport).toHaveBeenCalledTimes(
        mode === 'native-queued' ? 1 : 0,
      );
    }
    expect(share).toHaveBeenCalledTimes(mode === 'current' ? 1 : 0);
    expect(finished).toHaveBeenCalledTimes(mode === 'current' ? 1 : 0);
    expect(retired).toBeUndefined();
    await hook.unmount();
  },
);
