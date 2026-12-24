import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { deferred } from '../../../test-support/deferred';
import * as classifier from '../../diet/classifyDayPhotos';
import * as steps from '../../diet/dayClassificationSteps';
import type {
  DayPhoto,
  MealPhotoImportResult,
} from '../../diet/mealPhotoNative';
import { storedResult } from '../../diet/testSupport/dietTestSupport';
import { openLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import { lookupFixture } from '../../diet/testSupport/mealMenuRecognitionTestSupport';
import { createHarness } from './retainedDietRootFixture';

export const selectAgain = '다시 사진을 선택해 주세요.';
export const photosUnusable =
  '준비한 사진을 더 쓸 수 없어요. 다시 사진을 선택해 주세요.';
export const preparing = '선택한 사진을 준비하고 있어요.';

/** The retained Diet tab with a held scan and classification and a real copy of
 * every synthetic food photo, so a test can interrupt each step on its own. */
export async function dayPhotoHarness(count: number, hasConsent = true) {
  const f = await createHarness();
  const grants = await lookupFixture();
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(grants.database);
  f.actions.push.mockReturnValue({ name: 'diet-review', key: 'review' });
  const fresh: DayPhoto[] = Array.from({ length: count }, (_, index) => ({
    assetLocalId: `asset-${index}`,
    assetAt: new Date(Date.UTC(2026, 11, 7, 3, index)).toISOString(),
    contentHash: `preview-${index}`,
    revision: `cloud:asset-${index}`,
    jpeg: '',
  }));
  const ids = fresh.map(photo => photo.assetLocalId);
  const info = {
    access: 'full' as const,
    ids,
    fresh,
    registered: 0,
    skipped: 0,
    failed: 0,
  };
  const scan = deferred();
  const classification = deferred();
  const prepare = jest
    .spyOn(steps, 'prepareDayClassification')
    .mockImplementation(async () => {
      await scan.promise;
      return { status: 'ready', model: {} as never, info, hasConsent };
    });
  jest.spyOn(classifier, 'dayConsent').mockReturnValue({
    grant: async () => 'digest',
  } as never);
  const classify = jest
    .spyOn(steps, 'runDayPhotoBatches')
    .mockImplementation(async () => {
      await classification.promise;
      const results = new Map(ids.map(id => [id, 'food' as const]));
      return { status: 'done', outcome: { reason: 'complete', results } };
    });
  const stored: string[] = [];
  const copy = jest.fn(async (id: string) => {
    const result = {
      ...storedResult('0'),
      contentHash: `sha256:${id.slice(6).padStart(64, '0')}`,
    };
    f.store(result.id);
    stored.push(result.id);
    return result as MealPhotoImportResult | null;
  });
  // One mock answers only the storing overload; the scan that uses the other is held.
  f.native.dayPhoto = copy as unknown as typeof f.native.dayPhoto;
  const review = () =>
    f.session
      .getState()
      .review?.drafts.flatMap(draft => draft.photos.map(photo => photo.id))
      .sort();
  return {
    ...f,
    scan,
    classification,
    prepare,
    classify,
    stored,
    copy,
    /** Holds the copy at `index` until the test settles it. */
    holdCopy(index: number) {
      const held = deferred();
      const original = copy.getMockImplementation()!;
      copy.mockImplementation(async id => {
        if (id === `asset-${index}`) await held.promise;
        return original(id);
      });
      return held;
    },
    async start() {
      await screen.findByTestId(`diet-meal-card-meal-${f.photo.id}`);
      await fireEvent.press(
        await screen.findByTestId('diet-day-classification-button'),
      );
      await waitFor(() => expect(prepare).toHaveBeenCalledTimes(1));
    },
    async release(...held: { resolve(): void }[]) {
      for (const step of held) await act(async () => step.resolve());
    },
    async move(...phases: ('active' | 'inactive' | 'background')[]) {
      for (const phase of phases) await act(async () => f.phase(phase));
    },
    /** One interruption with its return, as the system sends the events. */
    async interrupt(kind: 'inactive' | 'background' | 'lock') {
      await act(async () => f.phase('inactive'));
      if (kind === 'lock') await act(async () => f.lock());
      if (kind !== 'inactive') await act(async () => f.phase('background'));
      if (kind === 'lock') await act(async () => f.unlock());
      await act(async () => f.phase('active'));
    },
    async expectReview() {
      await waitFor(() => expect(f.actions.push).toHaveBeenCalledTimes(1));
      expect(f.actions.push).toHaveBeenCalledWith('diet-review');
      expect(review()).toHaveLength(count);
      expect(review()).toEqual([...stored].sort());
      expect(f.native.discardPhotos).not.toHaveBeenCalled();
      expect(screen.queryByText(selectAgain)).toBeNull();
    },
    close() {
      jest.restoreAllMocks();
      grants.close();
      f.close();
    },
  };
}
