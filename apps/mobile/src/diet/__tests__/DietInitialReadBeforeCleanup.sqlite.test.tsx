import '../../../test-support/mocks/navigationLeaveRegistration';
import '../testSupport/mockMealPhotoNative';
import '../testSupport/mockMealSessionDate';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import { openConversationToolLoadStore } from '../../storage/testSupport/conversationToolLoadFixture';
import { DietHomeScreen } from '../testSupport/dietHomeScreen';
import { createDietRepository } from '../dietRepository';
import { mealIdsFor } from '../dietRegistration';
import { createDietSession } from '../dietSession';
import { mealPhotoNative } from '../mealPhotoNative';
import { DietProviders } from '../testSupport/dietScreenSupport';
import { fakeNative, preparedPhoto } from '../testSupport/dietTestSupport';

jest.mock('../../storage/officialDatabaseClient', () => ({}));

test.each([
  [false, false],
  [true, false],
  [true, true],
] as const)(
  'shows committed meals before guarded cold tombstone cleanup settles (tombstone %s, exit before settlement %s)',
  async (tombstone, leave) => {
    const store = await openConversationToolLoadStore();
    const fake = fakeNative();
    jest.mocked(mealPhotoNative).mockReturnValue(fake.native);
    const repository = createDietRepository(
      async () => store.database,
      fake.native,
    );
    const actions = {
      push: jest.fn(() => null),
      replace: jest.fn(() => null),
      onBack: jest.fn(async () => true),
      onHome: jest.fn(async () => true),
    };
    const session = createDietSession('2026-12-07');
    async function save(digit: string) {
      const photo = preparedPhoto(digit);
      fake.store(photo.id);
      const drafts = [{ key: photo.id, photos: [photo] }];
      await repository.saveDrafts(
        drafts,
        mealIdsFor(drafts),
        '2026-12-07T05:00:00.000Z',
      );
      return { id: `meal-${photo.id}`, photoId: photo.id };
    }
    const visible = await save('a');
    const removed = tombstone ? await save('b') : undefined;
    if (removed)
      await store.database.execute(
        'UPDATE meal_entries SET deleted_at = ? WHERE id = ?',
        ['2026-12-07T07:00:00.000Z', removed.id],
      );
    let resume!: () => void;
    const held = new Promise<void>(resolve => {
      resume = resolve;
    });
    expect(
      (
        await repository.loadDay('2026-12-07', {
          from: '2026-12-07',
          to: '2026-12-07',
        })
      ).meals.map(x => x.meal.id),
    ).toEqual([visible.id]);
    let reached = false;
    store.f.delayWorker(async sql => {
      const legacyScan = sql.includes(
        'SELECT 1 FROM meal_entries WHERE deleted_at IS NOT NULL LIMIT 1',
      );
      const markedRows =
        sql.includes('SELECT p.id FROM meal_photos p JOIN meal_entries m') &&
        sql.includes('m.deleted_at IS NOT NULL');
      if (tombstone ? markedRows : legacyScan) {
        reached = true;
        await held;
      }
    });
    const recovery = jest.spyOn(repository, 'recover');
    const rendering = await render(
      <DietProviders repository={repository} session={session}>
        <DietHomeScreen actions={actions} />
      </DietProviders>,
    );
    let unmounted = false;
    try {
      await waitFor(() => expect(reached).toBe(true));
      const card = await screen.findByTestId('diet-meal-card-' + visible.id);
      expect(card).toBeDisabled();
      if (removed)
        expect(screen.queryByTestId('diet-meal-card-' + removed.id)).toBeNull();
      expect(fake.native.reconcilePhotoFiles).not.toHaveBeenCalled();
      expect(fake.native.photoFiles).not.toHaveBeenCalled();
      if (leave) {
        await rendering.unmount();
        unmounted = true;
      }
      await act(async () => {
        resume();
        await recovery.mock.results[0]?.value;
      });
      expect(recovery).toHaveBeenCalledTimes(1);
      expect(fake.native.reconcilePhotoFiles).toHaveBeenCalledTimes(1);
      if (removed) {
        const { rows } = await store.database.execute(
          'SELECT id FROM meal_entries WHERE id = ?',
          [removed.id],
        );
        expect(rows).toEqual([]);
      }
      if (leave) expect(fake.native.photoFiles).not.toHaveBeenCalled();
      else expect(card).toBeEnabled();
    } finally {
      if (!unmounted) await rendering.unmount();
      resume();
      await recovery.mock.results[0]?.value;
      await store.f.close();
    }
  },
);

/** Hold one actual boundary, keeping the other ports able to settle. */
test.each([
  'canonical-store',
  'day-query',
  'native-file',
  'held-writer',
] as const)(
  'first committed day, native thumbnails and warm navigation settle in order: %s',
  async boundary => {
    const store = await openConversationToolLoadStore();
    const fake = fakeNative();
    jest.mocked(mealPhotoNative).mockReturnValue(fake.native);
    const session = createDietSession('2026-12-07');
    const actions = {
      push: jest.fn(() => null),
      replace: jest.fn(() => null),
      onBack: jest.fn(async () => true),
      onHome: jest.fn(async () => true),
    };
    let release!: () => void;
    const held = new Promise<void>(resolve => {
      release = resolve;
    });
    let pending = false;
    const repository = createDietRepository(async () => {
      if (pending && boundary === 'canonical-store') await held;
      return store.database;
    }, fake.native);
    const photo = preparedPhoto('a');
    fake.store(photo.id);
    const drafts = [{ key: photo.id, photos: [photo] }];
    await repository.saveDrafts(
      drafts,
      mealIdsFor(drafts),
      '2026-12-07T05:00:00.000Z',
    );
    const read = jest.spyOn(repository, 'loadDay');
    const cleanup = jest.spyOn(repository, 'recover');
    const actualFiles = jest
      .mocked(fake.native.photoFiles)
      .getMockImplementation()!;
    const files = jest
      .mocked(fake.native.photoFiles)
      .mockImplementation(async ids => {
        if (boundary === 'native-file') await held;
        return actualFiles(ids);
      });
    store.f.delayWorker(async sql => {
      if (boundary === 'day-query' && sql.includes('d.any_meal, d.dates'))
        await held;
    });
    let writer: Promise<unknown> | undefined;
    if (boundary === 'held-writer') {
      let mark!: () => void;
      const entered = new Promise<void>(resolve => {
        mark = resolve;
      });
      writer = store.database.transaction(async tx => {
        await tx.execute(
          'UPDATE meal_entries SET local_date = local_date WHERE id = ?',
          [`meal-${photo.id}`],
        );
        mark();
        await held;
      });
      await entered;
    }
    pending = true;
    const show = (active: boolean) => (
      <DietProviders repository={repository} session={session}>
        <DietHomeScreen actions={actions} active={active} />
      </DietProviders>
    );
    const view = await render(show(true));
    try {
      const textId = `diet-meal-card-meal-${photo.id}`;
      const staged = () => screen.queryByTestId(textId);
      await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
      expect(screen.getByTestId('diet-date-heading')).toBeVisible();
      if (boundary === 'native-file') {
        await screen.findByTestId(textId);
        await waitFor(() => expect(files).toHaveBeenCalledTimes(1));
        expect(screen.queryByText('사진을 찾을 수 없어요.')).toBeNull();
        expect(fake.native.ensureStampedPhotos).not.toHaveBeenCalled();
      } else {
        expect(screen.getByTestId('diet-loading')).toBeVisible();
        expect(staged()).toBeNull();
        expect(files).not.toHaveBeenCalled();
      }
      await act(async () => release());
      expect(await screen.findByTestId(textId)).toBeVisible();
      await waitFor(() => expect(files).toHaveBeenCalledTimes(1));
      await view.rerender(show(false));
      await view.rerender(show(true));
      expect(staged()).toBeVisible();
      expect(read).toHaveBeenCalledTimes(1);
      expect(files).toHaveBeenCalledTimes(1);
      await act(async () => session.update({ date: '2026-12-08' }));
      expect(await screen.findByTestId('diet-empty')).toBeVisible();
      expect(staged()).toBeNull();
      expect(read).toHaveBeenCalledTimes(2);
      expect(files).toHaveBeenCalledTimes(1);
      expect(cleanup).toHaveBeenCalledTimes(1);
    } finally {
      release();
      await view.unmount();
      await cleanup.mock.results[0]?.value;
      await writer;
      await store.f.close();
    }
  },
);
