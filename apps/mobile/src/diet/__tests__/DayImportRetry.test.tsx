import {
  render,
  screen,
  fireEvent,
  waitFor,
} from '@testing-library/react-native';
import { findExcludedMealPhotos } from '@orot/storage';
import { AppButton } from '../../layout/AppButton';
import { DayImportRetry } from '../DayImportRetry';
import { useDayImport } from '../useDayImport';
import { dietScreenFixture } from '../testSupport/dietScreenSupport';
import {
  cleanJpeg,
  lookupNow,
  lookupFixture,
} from '../testSupport/mealMenuRecognitionTestSupport';
import { hashOf, storedResult } from '../testSupport/dietTestSupport';
import { mealPhotoNative } from '../mealPhotoNative';
import { openLocalAgentMemoryDatabase } from '../../storage/secureDatabase';

jest.mock('../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../mealPhotoNative', () => ({
  ...jest.requireActual('../mealPhotoNative'),
  mealPhotoNative: jest.fn(),
}));

async function presentRetry() {
  const f = await dietScreenFixture();
  const db = await lookupFixture();
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(db.database);
  jest.mocked(mealPhotoNative).mockReturnValue(f.native);
  f.actions.push.mockReturnValue({ name: 'diet-review', key: 'review' });
  const received: string[] = [];
  const assets = ['a', 'b', 'c', 'd'].map((id, i) => ({
    assetLocalId: id,
    contentHash: hashOf(id),
    assetAt: lookupNow,
    revision: 'cloud:' + id,
    jpeg: cleanJpeg(i),
  }));
  f.native.dayPhoto = jest.fn(
    async (id: string, _day: string, revision: string) => {
      const first = !received.includes(id);
      received.push(id);
      if (revision !== 'cloud:' + id || (first && id !== 'b')) return null;
      return storedResult(id, null);
    },
  ) as unknown as typeof f.native.dayPhoto;
  const input = {
    ...f,
    day: '2026-12-07',
    registered: 0,
    active: () => true,
    saving: jest.fn(),
    finished: jest.fn(),
    controller: { current: new AbortController() },
    locked: { current: false },
    close: jest.fn(),
  };
  function Panel() {
    const imports = useDayImport(input);
    return imports.failed.length ? (
      <DayImportRetry imports={imports} />
    ) : (
      <AppButton
        title="Prepare"
        onPress={() => imports.prepare(assets, new Set(['a', 'b', 'c']))}
      />
    );
  }
  const view = await render(<Panel />);
  await fireEvent.press(screen.getByText('Prepare'));
  await screen.findByText('사진을 받지 못했어요.');
  return {
    ...f,
    db,
    received,
    view,
    close: () => {
      db.close();
      f.close();
    },
  };
}

test('retry keeps original numbering and persists exclusions only on proceed', async () => {
  const f = await presentRetry();
  try {
    // Exclusions must not be persisted while downloads are still pending retry.
    const before = await findExcludedMealPhotos(f.db.database, {
      assetLocalIds: ['d'],
      contentHashes: [hashOf('d')],
    });
    expect(before.assetLocalIds.has('d')).toBe(false);
    expect(screen.getByText(/1번 사진 다시 시도/)).toBeVisible();
    expect(screen.getByText(/2번 사진 다시 시도/)).toBeVisible();
    await fireEvent.press(screen.getByText(/1번 사진 다시 시도/));
    await screen.findByText('받은 사진 2장만 등록 검토');
    // After item 1 succeeds, item 2 keeps its original #2 label.
    expect(screen.queryByText(/1번 사진 다시 시도/)).toBeNull();
    expect(screen.getByText(/2번 사진 다시 시도/)).toBeVisible();
    expect(f.received).toEqual(['a', 'b', 'c', 'a']);
    expect(f.session.getState().review).toBeNull();
    await fireEvent.press(screen.getByText('실패한 항목 다시 시도'));
    await waitFor(() => expect(f.actions.push).toHaveBeenCalledTimes(1));
    const after = await findExcludedMealPhotos(f.db.database, {
      assetLocalIds: ['d'],
      contentHashes: [hashOf('d')],
    });
    expect(after.assetLocalIds.has('d')).toBe(true);
    expect(f.received).toEqual(['a', 'b', 'c', 'a', 'c']);
    expect(
      f.session
        .getState()
        .review?.drafts.flatMap(d => d.photos.map(p => p.assetLocalId))
        .sort(),
    ).toEqual(['a', 'b', 'c']);
    expect(f.session.getState().review?.failures).toEqual([]);
    await f.view.unmount();
    expect(f.native.discardPhotos).not.toHaveBeenCalled();
  } finally {
    f.close();
  }
});
test('leaving the retry panel discards staged files without persisting exclusions', async () => {
  const f = await presentRetry();
  try {
    await f.view.unmount();
    await waitFor(() =>
      expect(f.native.discardPhotos).toHaveBeenCalledTimes(1),
    );
    expect(jest.mocked(f.native.discardPhotos).mock.calls[0]![0]).toHaveLength(
      1,
    );
    const excluded = await findExcludedMealPhotos(f.db.database, {
      assetLocalIds: ['d'],
      contentHashes: [hashOf('d')],
    });
    expect(excluded.assetLocalIds.has('d')).toBe(false);
    expect(f.actions.push).not.toHaveBeenCalled();
  } finally {
    f.close();
  }
});
