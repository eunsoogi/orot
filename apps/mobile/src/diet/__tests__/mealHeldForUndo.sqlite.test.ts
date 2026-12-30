import { conversationChangeUndoMs } from '../../storage/conversationChangeExpiry';
import { undoConversationChange } from '../../storage/conversationChangeLines';
import {
  conversationChangeFixture,
  forget,
} from '../../storage/testSupport/conversationChangeFixture';
import { createDietRepository } from '../dietRepository';
import { mealIdsFor } from '../dietRegistration';
import { fakeNative, preparedPhoto } from '../testSupport/dietTestSupport';

const week = { from: '2026-12-07', to: '2026-12-13' };

test('a meal that a conversation removed keeps its rows and photo while it can come back', async () => {
  const f = await conversationChangeFixture();
  const phone = fakeNative();
  const diet = createDietRepository(async () => f.database, phone.native);
  const meals = async () =>
    (await diet.loadDay('2026-12-07', week)).meals.map(({ meal }) => meal.id);
  const photo = preparedPhoto('a', '2026-12-07T03:34:10.000Z');
  phone.store(photo.id);
  const drafts = [{ key: photo.id, photos: [photo] }];
  try {
    await diet.saveDrafts(drafts, mealIdsFor(drafts), new Date().toISOString());
    const saved = await meals();
    expect(saved).toHaveLength(1);

    const first = await f.say('그 식사 기록은 지워줘.', [
      forget('식사', 'record'),
    ]);
    expect(first.lines[0]).toMatchObject({ item: 'record', undoable: true });
    expect(await meals()).toEqual([]);
    // The next start of the app clears removed meals, but not this one.
    const later = () => new Date(Date.now() + 60_000).toISOString();
    await diet.recover(later());
    expect(phone.files.has(photo.id)).toBe(true);
    expect(await undoConversationChange(f.database, first.lines[0]!.id)).toBe(
      true,
    );
    expect(await meals()).toEqual(saved);

    const again = await f.say('그 식사 기록은 지워줘.', [
      forget('식사', 'record'),
    ]);
    const over = Date.now() + conversationChangeUndoMs + 1;
    jest.spyOn(Date, 'now').mockReturnValue(over);
    await diet.recover(new Date(over).toISOString());
    expect(phone.files.has(photo.id)).toBe(false);
    expect(await undoConversationChange(f.database, again.lines[0]!.id)).toBe(
      false,
    );
    expect(await meals()).toEqual([]);
  } finally {
    jest.restoreAllMocks();
    f.close();
  }
});
