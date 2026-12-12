import { act, renderHook, waitFor } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import type { StoredMeal } from '@orot/storage';
import { acknowledgeMealExport } from '../dietExportAcknowledgement';
import { mealExportChoice } from '../mealPhotoExport';
import { mealPhotoNative, type MealPhotoFiles } from '../mealPhotoNative';
import { saveExportMeal } from '../testSupport/dietExportSupport';
import { dietScreenFixture } from '../testSupport/dietScreenSupport';
import { useMealPhotoExport } from '../useMealPhotoExport';

/** SPEC 4.6 at the hook: one run at a time, counted gaps, and quiet stops. Synthetic meals only. */
jest.mock('../dietExportAcknowledgement', () => ({
  acknowledgeMealExport: jest.fn(async () => true),
}));
jest.mock('../mealPhotoNative', () => ({
  ...jest.requireActual('../mealPhotoNative'),
  mealPhotoNative: jest.fn(),
}));

let fixture: Awaited<ReturnType<typeof dietScreenFixture>>;
let stored: StoredMeal;

beforeEach(async () => {
  fixture = await dietScreenFixture('2026-12-07');
  jest.mocked(mealPhotoNative).mockReturnValue(fixture.native);
  const meal = await saveExportMeal(fixture, '2026-12-07T03:00:00.000Z', 2);
  stored = (await fixture.repository.readMeal(meal.mealId))!;
});

afterEach(() => {
  fixture.close();
  jest.restoreAllMocks();
});

async function exporter() {
  const onNotice = jest.fn();
  const view = await renderHook(() => useMealPhotoExport(onNotice));
  const notices = () => onNotice.mock.calls.flat().filter(Boolean);
  return { run: () => view.result.current.run, notices };
}
const all = () => [mealExportChoice(stored, null)];
const rejectWith = (code: string) =>
  jest
    .mocked(fixture.native.exportStampedPhotos)
    .mockRejectedValueOnce(Object.assign(new Error(code), { code }));

test('a second run while the first one runs is skipped', async () => {
  let close: (value: { status: 'completed'; missing: 0 }) => void = () =>
    undefined;
  jest.mocked(fixture.native.exportStampedPhotos).mockImplementationOnce(
    () =>
      new Promise(resolve => {
        close = resolve;
      }),
  );
  const { run } = await exporter();
  let first: Promise<string> | undefined;
  await act(async () => {
    first = run()(all(), 'anchor');
  });
  await act(async () => {
    await expect(run()(all(), 'anchor')).resolves.toBe('skipped');
  });
  await waitFor(() =>
    expect(fixture.native.exportStampedPhotos).toHaveBeenCalledTimes(1),
  );
  expect(fixture.native.ensureStampedPhotos).toHaveBeenCalledTimes(1);
  await act(async () => close({ status: 'completed', missing: 0 }));
  await expect(first).resolves.toBe('completed');
});

test('an export whose owner retires during acknowledgement never calls the native photo service', async () => {
  let isCurrent = true;
  let approve!: (value: boolean) => void;
  jest.mocked(acknowledgeMealExport).mockImplementationOnce(
    () =>
      new Promise(resolve => {
        approve = resolve;
      }),
  );
  const { run, notices } = await exporter();
  let pending: Promise<string> | undefined;
  await act(async () => {
    pending = run()(all(), 'anchor', undefined, () => isCurrent);
  });
  isCurrent = false;
  await act(async () => approve(true));
  await expect(pending).resolves.toBe('skipped');
  expect(fixture.native.ensureStampedPhotos).not.toHaveBeenCalled();
  expect(fixture.native.exportStampedPhotos).not.toHaveBeenCalled();
  expect(notices()).toEqual([]);
});

test('retry from a retired repository cannot reuse its captured photo choices', async () => {
  let isCurrent = true;
  rejectWith('MEAL_PHOTO_EXPORT_UNAVAILABLE');
  const { run, notices } = await exporter();
  await act(async () => {
    await expect(
      run()(all(), 'anchor', undefined, () => isCurrent),
    ).resolves.toBe('failed');
  });
  const notice = notices()[0];
  expect(notice?.onRetry).toEqual(expect.any(Function));
  isCurrent = false;
  await act(async () => notice?.onRetry?.());
  expect(fixture.native.ensureStampedPhotos).toHaveBeenCalledTimes(1);
  expect(fixture.native.exportStampedPhotos).toHaveBeenCalledTimes(1);
});

test('photos already known to be gone are counted with the ones native code misses', async () => {
  const [kept] = stored.photos;
  const files = { [kept!.id]: {} as MealPhotoFiles };
  const { run, notices } = await exporter();
  await act(async () => {
    await expect(
      run()([mealExportChoice(stored, files)], 'anchor'),
    ).resolves.toBe('completed');
  });
  expect(notices()).toEqual([
    { message: '사진 1장은 찾을 수 없어 빼고 내보냈어요.' },
  ]);
});

test('leaving the foreground as the sheet opens stops quietly', async () => {
  let onChange: ((state: AppStateStatus) => void) | undefined;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((type, fn) => {
    if (type === 'change') onChange = fn as typeof onChange;
    return { remove: jest.fn() } as never;
  });
  jest
    .mocked(fixture.native.exportStampedPhotos)
    .mockImplementationOnce(async () => {
      onChange?.('background');
      throw Object.assign(new Error('unavailable'), {
        code: 'MEAL_PHOTO_EXPORT_UNAVAILABLE',
      });
    });
  const { run, notices } = await exporter();
  await act(async () => {
    await expect(run()(all(), 'anchor')).resolves.toBe('cancelled');
  });
  expect(notices()).toEqual([]);

  // Back in the foreground, the next export starts fresh.
  await act(async () => {
    await expect(run()(all(), 'anchor')).resolves.toBe('completed');
  });
});

test.each([
  'MEAL_PHOTO_EXPORT_UNAVAILABLE',
  'MEAL_PHOTO_EXPORT_FAILED',
  'MEAL_PHOTO_EXPORT_CLEANUP_FAILED',
])('%s after the app went inactive says nothing', async code => {
  rejectWith(code);
  const { run, notices } = await exporter();
  const state = Object.getOwnPropertyDescriptor(AppState, 'currentState')!;
  Object.defineProperty(AppState, 'currentState', {
    configurable: true,
    value: 'inactive',
  });
  try {
    await act(async () => {
      await expect(run()(all(), 'anchor')).resolves.toBe('cancelled');
    });
  } finally {
    Object.defineProperty(AppState, 'currentState', state);
  }
  expect(notices()).toEqual([]);
});

test('a failed cleanup says nothing; a refused activity says so once, without a retry', async () => {
  const { run, notices } = await exporter();
  rejectWith('MEAL_PHOTO_EXPORT_CLEANUP_FAILED');
  await act(async () => {
    await expect(run()(all(), 'anchor')).resolves.toBe('skipped');
  });
  expect(notices()).toEqual([]);

  // #3315 A: the sheet already closed, so the screen says it once, in a neutral tone.
  rejectWith('MEAL_PHOTO_EXPORT_FAILED');
  await act(async () => {
    await expect(run()(all(), 'anchor')).resolves.toBe('failed');
  });
  expect(notices()).toEqual([
    { message: '내보내지 못했어요. 다시 내보내 주세요.' },
  ]);
});

test('a sheet that cannot open in the foreground says so and can be tried again', async () => {
  const { run, notices } = await exporter();
  rejectWith('MEAL_PHOTO_EXPORT_UNAVAILABLE');
  await act(async () => {
    await expect(run()(all(), 'anchor')).resolves.toBe('failed');
  });
  // #3315 B: its own words, not the stamp failure ones.
  const [notice] = notices();
  expect(notice).toEqual(
    expect.objectContaining({
      message: '공유 화면을 열지 못했어요.',
      tone: 'danger',
    }),
  );
  await act(async () => notice.onRetry());
  await waitFor(() =>
    expect(fixture.native.exportStampedPhotos).toHaveBeenCalledTimes(2),
  );
});
