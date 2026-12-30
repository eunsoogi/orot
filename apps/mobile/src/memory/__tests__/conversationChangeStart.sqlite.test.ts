import { conversationChangeUndoMs } from '../../storage/conversationChangeExpiry';
import {
  conversationChangeFixture,
  forget,
  save,
} from '../../storage/testSupport/conversationChangeFixture';
import { openApp, phoneLock } from '../testSupport/stoppedSourceDeletion';

afterEach(() => jest.restoreAllMocks());

test('the start of the app removes an earlier text after its seven days', async () => {
  const f = await conversationChangeFixture();
  try {
    await f.say('저는 메트포르민을 먹어요.', [
      save('메트포르민을 먹어요.', '메트포르민을 먹어요'),
    ]);
    const { requestId } = await f.say('메트포르민 얘기는 잊어줘.', [
      forget('메트포르민'),
    ]);
    const kept = async () =>
      (
        await f.database.execute(
          'SELECT copy_json FROM conversation_changes WHERE copy_json IS NOT NULL',
        )
      ).rows.length;
    const lock = phoneLock();
    const app = openApp({ database: f.database, files: {}, kind: 'recording' });
    await app.start();
    expect(await kept()).toBe(1);

    const over = Date.now() + conversationChangeUndoMs + 1;
    jest.spyOn(Date, 'now').mockReturnValue(over);
    lock.available = false;
    await app.start();
    expect(await kept()).toBe(1);
    lock.set(true);
    await app.start();
    expect(await kept()).toBe(0);
    // The status line itself stays in the conversation.
    expect(await f.lines(requestId)).toMatchObject([
      { action: 'forget', state: 'done', undoable: false },
    ]);
  } finally {
    f.close();
  }
});
