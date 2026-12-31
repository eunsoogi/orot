import { listSavedMemories } from '@orot/agent-memory';
import { createRecordRepository } from '@orot/storage';
import { SqlCipherAgentMemoryStorage } from '../agentMemoryStorage';
import {
  conversationChangeUndoMs,
  expireConversationChanges,
} from '../conversationChangeExpiry';
import { undoConversationChange } from '../conversationChangeLines';
import {
  change,
  conversationChangeFixture,
  forget,
  save,
} from '../testSupport/conversationChangeFixture';

type Fixture = Awaited<ReturnType<typeof conversationChangeFixture>>;
let f: Fixture;
beforeEach(async () => {
  f = await conversationChangeFixture();
});
afterEach(() => {
  jest.restoreAllMocks();
  f.close();
});

describe('the kept copy', () => {
  const copies = async () =>
    (
      await f.database.execute(
        'SELECT copy_json FROM conversation_changes WHERE copy_json IS NOT NULL',
      )
    ).rows.length;
  let removal: Awaited<ReturnType<Fixture['say']>>;
  beforeEach(async () => {
    await f.say('저는 메트포르민을 먹어요.', [
      save('메트포르민을 먹어요.', '메트포르민을 먹어요'),
    ]);
    removal = await f.say('메트포르민 얘기는 잊어줘.', [forget('메트포르민')]);
    expect(await copies()).toBe(1);
  });

  test('ends after seven days and the line stays', async () => {
    const at = Date.now() + conversationChangeUndoMs + 1;
    jest.spyOn(Date, 'now').mockReturnValue(at);
    const [line] = await f.lines(removal.requestId);
    expect(line).toMatchObject({ state: 'done', undoable: false });
    expect(line.removedText).toBeUndefined();
    expect(await undoConversationChange(f.database, line.id)).toBe(false);
    expect(await f.memories()).toEqual([]);
    expect(await copies()).toBe(0);
    await f.say('안녕하세요.', [save('안녕', '안녕')]);
    expect(await copies()).toBe(0);
  });

  test.each([
    ['still stored', false],
    ['already removed', true],
  ])('an undo that comes too late says so: copy %s', async (_, removed) => {
    const text = '저는 우유를 싫어해요.';
    const added = await f.say(text, [save(text, text)]);
    const at = Date.now() + conversationChangeUndoMs + 1;
    jest.spyOn(Date, 'now').mockReturnValue(at);
    if (removed) await expireConversationChanges(f.database);
    for (const { lines, requestId } of [removal, added]) {
      expect(await undoConversationChange(f.database, lines[0].id)).toBe(false);
      const [line] = await f.lines(requestId);
      expect(line).toMatchObject({
        state: 'done',
        undoable: false,
        undoFailed: true,
      });
      expect(line.removedText).toBeUndefined();
      expect(line.opens).toBeUndefined();
    }
    expect(await f.memories()).toEqual([text]);
    expect(await copies()).toBe(0);
  });

  test('an undo that failed in time can be tried again until its time is over', async () => {
    const [{ id }] = removal.lines;
    await f.database.execute(
      "CREATE TRIGGER refuse BEFORE INSERT ON manual_history_entries BEGIN SELECT RAISE(ABORT, 'synthetic'); END",
    );
    expect(await undoConversationChange(f.database, id)).toBe(false);
    const [line] = await f.lines(removal.requestId);
    expect(line).toMatchObject({ undoable: true, undoFailed: true });
    expect(line.removedText).toBe('메트포르민을 먹어요.');
    const at = Date.now() + conversationChangeUndoMs + 1;
    const clock = jest.spyOn(Date, 'now').mockReturnValue(at);
    // Nobody pressed it again, so the line only says what was done.
    expect((await f.lines(removal.requestId))[0]).toMatchObject({
      state: 'done',
      undoable: false,
      undoFailed: false,
    });
    clock.mockRestore();
    await f.database.execute('DROP TRIGGER refuse');
    expect(await undoConversationChange(f.database, id)).toBe(true);
    expect(await f.memories()).toEqual(['메트포르민을 먹어요.']);
  });

  test('goes when everything is deleted', async () => {
    await createRecordRepository(f.database).deleteAllLocalData();
    expect(await copies()).toBe(0);
  });

  test('is in no list and in nothing that a lookup reads', async () => {
    expect(JSON.stringify(await f.history.listEvidence())).not.toContain(
      '메트포르민',
    );
    const stored = new SqlCipherAgentMemoryStorage(f.database);
    expect(JSON.stringify(await listSavedMemories(stored))).not.toContain(
      '메트포르민',
    );
  });

  test('goes with its conversation', async () => {
    await f.storage.deleteSession('session');
    expect(await copies()).toBe(0);
  });

  test('is not made when the person deletes with a button', async () => {
    await f.say('저는 우유를 싫어해요.', [
      save('우유를 싫어해요.', '우유를 싫어해요'),
    ]);
    const [entry] = await f.history.list();
    await f.history.delete(entry.id);
    expect(await copies()).toBe(1);
  });

  test('of a change ends when the item changes again', async () => {
    const added = await f.say('저는 커피를 좋아해요.', [
      save('커피를 좋아해요.', '커피를 좋아해요'),
    ]);
    const first = await f.say('이제 커피는 싫어해요.', [
      change('커피', '이제 커피를 싫어해요.', '이제 커피는 싫어해요'),
    ]);
    const second = await f.say('다시 커피를 좋아해요.', [
      change('커피', '다시 커피를 좋아해요.', '다시 커피를 좋아해요'),
    ]);
    expect((await f.lines(added.requestId))[0].undoable).toBe(false);
    expect((await f.lines(first.requestId))[0].undoable).toBe(false);
    expect((await f.lines(second.requestId))[0].undoable).toBe(true);
    // Every line opens the memory as it is now.
    const [entry] = await f.history.list();
    for (const { requestId } of [added, first, second])
      expect((await f.lines(requestId))[0].opens?.id).toBe(entry.id);
    // A press that comes from an older screen takes nothing back and says so.
    const [older] = await f.lines(first.requestId);
    const now = await f.memories();
    expect(await undoConversationChange(f.database, older.id)).toBe(false);
    expect(await f.memories()).toEqual(now);
    expect((await f.lines(first.requestId))[0]).toMatchObject({
      undoable: false,
      undoFailed: true,
    });
  });
});
