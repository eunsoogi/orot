import {
  change,
  conversationChangeFixture,
  forget,
  save,
} from '../testSupport/conversationChangeFixture';

test('status lines continue to open the current text after each correction', async () => {
  const f = await conversationChangeFixture();
  try {
    const added = await f.say('저는 커피를 좋아해요.', [
      save('커피를 좋아해요.', '커피를 좋아해요'),
    ]);
    const first = await f.say('이제 커피는 싫어해요.', [
      change('커피', '이제 커피를 싫어해요.', '이제 커피는 싫어해요'),
    ]);
    const second = await f.say('다시 커피를 좋아해요.', [
      change('커피', '다시 커피를 좋아해요.', '다시 커피를 좋아해요'),
    ]);
    const [entry] = await f.history.list({ includeSuperseded: true });
    expect(entry.details).toBe('다시 커피를 좋아해요.');
    for (const { requestId } of [added, first, second])
      expect((await f.lines(requestId))[0].opens?.id).toBe(entry.id);
    expect(await f.history.list({ includeSuperseded: true })).toHaveLength(1);
  } finally {
    f.close();
  }
});

test('a deletion erases the saved wording and records the exact item ID once', async () => {
  const f = await conversationChangeFixture();
  try {
    const words = '저는 아침에 메트포르민 15mg을 먹어요.';
    await f.say(words, [save(words, words)]);
    const [entry] = await f.history.list();
    const { requestId, lines } = await f.say('메트포르민 기억을 지워 줘.', [
      forget('메트포르민'),
      forget('메트포르민'),
    ]);
    expect(lines).toMatchObject([{ action: 'forget', state: 'done' }]);
    const { rows } = await f.database.execute(
      'SELECT * FROM conversation_changes WHERE request_id = ?',
      [requestId],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].item_id).toBe(entry.id);
    expect(JSON.stringify(rows)).not.toContain(words);
    expect(await f.history.list({ includeSuperseded: true })).toEqual([]);
  } finally {
    f.close();
  }
});
