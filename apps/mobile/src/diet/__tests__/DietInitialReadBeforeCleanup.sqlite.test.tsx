import { act, render, screen, waitFor } from '@testing-library/react-native';
import { openConversationToolLoadStore } from '../../storage/testSupport/conversationToolLoadFixture';
import { DietHomeRoute } from '../DietHomeRoute';
import { createDietRepository } from '../dietRepository';
import { mealIdsFor } from '../dietRegistration';
import { createDietSession } from '../dietSession';
import { mealPhotoNative } from '../mealPhotoNative';
import { DietProviders } from '../testSupport/dietScreenSupport';
import { fakeNative, preparedPhoto } from '../testSupport/dietTestSupport';

jest.mock('@op-engineering/op-sqlite', () => ({}));
jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: jest.fn(),
}));
jest.mock('../dietSession', () => ({
  ...jest.requireActual('../dietSession'),
  localDateKey: () => '2026-12-07',
}));
jest.mock('../mealPhotoNative', () => ({
  ...jest.requireActual('../mealPhotoNative'),
  mealPhotoNative: jest.fn(),
}));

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
      await repository.deleteMeal(removed.id, '2026-12-07T07:00:00.000Z');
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
      if (
        sql.includes('SELECT p.id FROM meal_photos p JOIN meal_entries m') &&
        sql.includes('m.deleted_at <=')
      ) {
        reached = true;
        await held;
      }
    });
    const recovery = jest.spyOn(repository, 'recover');
    const rendering = await render(
      <DietProviders repository={repository} session={session}>
        <DietHomeRoute actions={actions} />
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
