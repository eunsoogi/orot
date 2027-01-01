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

const shape = (lines: Awaited<ReturnType<Fixture['lines']>>) =>
  lines.map(({ item, action, state, undoable }) =>
    [item, action, state, undoable ? 'undo' : ''].join(' ').trim(),
  );

describe.each(['memory', 'record'] as const)('a %s', item => {
  const text = '메트포르민을 먹어요.';
  const read = () => (item === 'memory' ? f.memories() : f.records());
  beforeEach(async () => {
    await f.say('저는 메트포르민을 먹어요.', [
      save(text, '메트포르민을 먹어요', item),
    ]);
    expect(await read()).toEqual([text]);
  });

  test('changes at once and goes back at once', async () => {
    const { requestId, lines } = await f.say('이제 그 약은 안 먹어요.', [
      change(
        '메트포르민',
        '이제 메트포르민을 안 먹어요.',
        '이제 그 약은 안 먹어요',
        item,
      ),
    ]);
    expect(await read()).toEqual(['이제 메트포르민은 안 먹어요.']);
    expect(shape(lines)).toEqual([`${item} change done undo`]);
    const [entry] = await f.history.list({ includeSuperseded: true });
    expect(entry.id).toBe(lines[0].opens?.id);
    expect(await undoConversationChange(f.database, lines[0].id)).toBe(true);
    expect(await read()).toEqual([text]);
    expect(shape(await f.lines(requestId))).toEqual([`${item} change undone`]);
  });

  test('is removed at once and comes back with its message', async () => {
    const [message] = await f.sourceOf(text);
    const { requestId, lines } = await f.say('메트포르민 얘기는 잊어줘.', [
      forget('메트포르민', item),
    ]);
    expect(await read()).toEqual([]);
    expect(lines).toMatchObject([
      { action: 'forget', state: 'done', undoable: true, removedText: text },
    ]);
    expect(lines[0].opens).toBeUndefined();
    const { rows } = await f.database.execute(
      'SELECT result_json FROM conversation_artifacts WHERE id = ?',
      [requestId],
    );
    expect(String(rows[0].result_json)).not.toContain(text);
    await undoConversationChange(f.database, lines[0].id);
    expect(await read()).toEqual([text]);
    expect(await f.sourceOf(text)).toEqual([message]);
    expect((await f.lines(requestId))[0]).toMatchObject({ state: 'undone' });
    expect((await f.lines(requestId))[0].removedText).toBeUndefined();
  });

  test('that was added is removed by the undo', async () => {
    const { lines } = await f.say('저는 우유를 싫어해요.', [
      save('우유를 싫어해요.', '우유를 싫어해요', item),
    ]);
    await undoConversationChange(f.database, lines[0].id);
    expect(await read()).toEqual([text]);
  });

  test('comes back once when the undo is pressed twice', async () => {
    const { requestId, lines } = await f.say('메트포르민 얘기는 잊어줘.', [
      forget('메트포르민', item),
    ]);
    const undo = () => undoConversationChange(f.database, lines[0].id);
    expect((await Promise.all([undo(), undo()])).sort()).toEqual([false, true]);
    expect(await read()).toEqual([text]);
    expect(shape(await f.lines(requestId))).toEqual([`${item} forget undone`]);
  });

  test('keeps what the person wrote after the change', async () => {
    const { requestId, lines } = await f.say('이제 그 약은 안 먹어요.', [
      change(
        '메트포르민',
        '이제 메트포르민을 안 먹어요.',
        '이제 그 약은 안 먹어요',
        item,
      ),
    ]);
    const own = '메트포르민을 반으로 줄였어요.';
    const [{ kind, title, effectiveDate }] = await f.history.list();
    await f.history.correct(lines[0].opens!.id!, {
      kind,
      title,
      effectiveDate,
      details: own,
    });
    expect((await f.lines(requestId))[0].undoable).toBe(false);
    expect(await undoConversationChange(f.database, lines[0].id)).toBe(false);
    expect(await read()).toEqual([own]);
  });

  test('stays when the request fits no item or several', async () => {
    await f.say('저는 비타민도 먹어요.', [
      save('비타민도 먹어요.', '비타민도 먹어요', item),
    ]);
    const before = await read();
    for (const target of ['아스피린', '먹어요']) {
      const { lines } = await f.say('그거 잊어줘.', [forget(target, item)]);
      expect(shape(lines)).toEqual([`${item} forget failed`]);
    }
    expect(await read()).toEqual(before);
  });

  test('stays as it was when the change cannot be stored', async () => {
    const execute = f.database.transaction.bind(f.database);
    jest.spyOn(f.database, 'transaction').mockImplementation(operation =>
      execute(tx =>
        operation({
          ...tx,
          commit: () => tx.commit(),
          rollback: () => tx.rollback(),
          execute: (sql, values) =>
            sql.startsWith('DELETE FROM manual_history_entries')
              ? Promise.reject(new Error('Synthetic full disk.'))
              : tx.execute(sql, values),
        }),
      ),
    );
    const { lines } = await f.say('메트포르민 얘기는 잊어줘.', [
      forget('메트포르민', item),
    ]);
    expect(shape(lines)).toEqual([`${item} forget failed`]);
    expect(await read()).toEqual([text]);
  });
});
