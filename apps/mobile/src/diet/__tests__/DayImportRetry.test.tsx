import {
  render,
  screen,
  fireEvent,
  waitFor,
} from '@testing-library/react-native';
import { installDisplayTransitions } from '../../../test-support/displayTransitions';
import { findExcludedMealPhotos } from '@orot/storage';
import { useRef } from 'react';
import { AppButton } from '../../layout/AppButton';
import { DayImportRetry } from '../DayImportRetry';
import { useDayImport } from '../useDayImport';
import { useDayLifecycle } from '../useDayLifecycle';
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

const transitions = installDisplayTransitions();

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
      const result = storedResult(id, null);
      f.store(result.id);
      return result;
    },
  ) as unknown as typeof f.native.dayPhoto;
  let active = true;
  let onRetire: (() => void) | undefined;
  const actions = {
    ...f.actions,
    ownership: {
      isCurrent: () => active,
      isRouteActive: () => active,
      subscribe: (listener: () => void) => {
        onRetire = listener;
        return () => {
          onRetire = undefined;
        };
      },
    },
  };
  const input = {
    ...f,
    day: '2026-12-07',
    actions,
    active: () => active,
    saving: jest.fn(),
    finished: jest.fn(),
    close: jest.fn(),
  };
  function Panel() {
    const discardRef = useRef(() => {});
    const lifecycle = useDayLifecycle(actions, input.active, () =>
      discardRef.current(),
    );
    const imports = useDayImport({ ...input, withJob: lifecycle.withJob });
    discardRef.current = imports.discard;
    return imports.failed.length ? (
      <DayImportRetry imports={imports} />
    ) : (
      <AppButton
        title="Prepare"
        onPress={() =>
          lifecycle.withJob(
            job => imports.prepare(assets.slice(0, 3), job.signal),
            () => input.finished(),
          )
        }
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
    retire: () => {
      active = false;
      onRetire?.();
    },
    close: () => {
      db.close();
      f.close();
    },
  };
}

test('retry keeps original numbering, never excludes and transfers files before route retirement', async () => {
  const f = await presentRetry();
  try {
    // Only classified food reaches this panel; nothing opts unselected photos out.
    const before = await findExcludedMealPhotos(f.db.database, {
      assetLocalIds: ['d'],
      contentHashes: [hashOf('d')],
    });
    expect(before.assetLocalIds.has('d')).toBe(false);
    await transitions(() => {
      expect(screen.getByText(/1번 사진 다시 시도/)).toBeVisible();
      expect(screen.getByText(/2번 사진 다시 시도/)).toBeVisible();
      expect(f.native.discardPhotos).not.toHaveBeenCalled();
    });
    expect(screen.getByText(/2번 사진 다시 시도/)).toBeVisible();
    await fireEvent.press(screen.getByText(/1번 사진 다시 시도/));
    await screen.findByText('받은 사진 2장만 등록 검토');
    // After item 1 succeeds, item 2 keeps its original #2 label.
    expect(screen.queryByText(/1번 사진 다시 시도/)).toBeNull();
    expect(screen.getByText(/2번 사진 다시 시도/)).toBeVisible();
    expect(f.received).toEqual(['a', 'b', 'c', 'a']);
    expect(f.session.getState().review).toBeNull();
    f.actions.push.mockImplementation(() => {
      f.retire();
      return { name: 'diet-review', key: 'review' };
    });
    await fireEvent.press(screen.getByText('실패한 항목 다시 시도'));
    await waitFor(() => expect(f.actions.push).toHaveBeenCalledTimes(1));
    const after = await findExcludedMealPhotos(f.db.database, {
      assetLocalIds: ['d'],
      contentHashes: [hashOf('d')],
    });
    expect(after.assetLocalIds.has('d')).toBe(false);
    expect(f.received).toEqual(['a', 'b', 'c', 'a', 'c']);
    expect(
      f.session
        .getState()
        .review?.drafts.flatMap(d => d.photos.map(p => p.assetLocalId))
        .sort(),
    ).toEqual(['a', 'b', 'c']);
    expect(f.session.getState().review?.failures).toEqual([]);
    const drafts = f.session.getState().review!.drafts;
    const ids = drafts.flatMap(draft => draft.photos.map(photo => photo.id));
    await f.view.unmount();
    const saved = await f.repository.saveDrafts(
      drafts,
      () => 'saved-meal',
      lookupNow,
    );
    if (saved.status !== 'saved') throw new Error('Expected a new meal');
    const committed = await f.repository.readMeal(saved.mealIds[0]!);
    expect(committed?.photos.map(photo => photo.id).sort()).toEqual(
      [...ids].sort(),
    );
    expect(Object.keys(await f.repository.photoFiles(ids)).sort()).toEqual(
      [...ids].sort(),
    );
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
