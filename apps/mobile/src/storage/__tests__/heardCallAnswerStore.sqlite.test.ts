import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';

const text = '  합성 자막 답변\n그대로 ';
const input = {
  id: 'heard-answer:live-1-1:2:synthetic',
  owner: { id: 'call-session', version: 0 },
  answer: text,
  current: () => true,
};

const withSession = (
  run: (f: {
    storage: ReturnType<typeof createConversationArtifactStorage>;
    database: Parameters<typeof createConversationArtifactStorage>[0];
    /** Listed links, readable text and the text rows still in the database. */
    kept(): Promise<unknown[]>;
  }) => Promise<void>,
) =>
  withMigratedDatabase(async ({ database }) => {
    const storage = createConversationArtifactStorage(database);
    await storage.createSession(
      input.owner.id,
      await storage.currentGeneration(),
    );
    await run({
      storage,
      database,
      async kept() {
        const table = await database.execute(
          "SELECT 1 FROM sqlite_master WHERE name='heard_call_answers'",
        );
        const { rows } = table.rows.length
          ? await database.execute('SELECT answer FROM heard_call_answers')
          : { rows: [] };
        return [
          (await storage.listSavedConversationAnswers()).length,
          await storage.readSavedConversationAnswer(input.id, () => true),
          rows.length,
        ];
      },
    });
  });

test('keeps the exact text once, however often the save repeats', () =>
  withSession(async ({ storage, kept }) => {
    expect(await storage.saveHeardCallAnswer(input)).toBe(true);
    expect(await storage.saveHeardCallAnswer(input)).toBe(true);
    expect(await kept()).toEqual([1, text, 1]);
    await expect(
      storage.saveHeardCallAnswer({ ...input, answer: 'Other words' }),
    ).rejects.toThrow('not kept');
    expect(await kept()).toEqual([1, text, 1]);
    expect(
      await storage.readSavedConversationAnswer(input.id, () => false),
    ).toBeNull();
  }));

test.each([
  ['a retired call', { current: () => false }],
  ['another conversation', { owner: { id: 'foreign', version: 0 } }],
  ['an expired version', { owner: { ...input.owner, version: 1 } }],
  ['an answer without text', { answer: ' \n' }],
])('writes nothing for %s', (_, change) =>
  withSession(async ({ storage, kept }) => {
    await expect(
      storage.saveHeardCallAnswer({ ...input, ...change }),
    ).rejects.toThrow();
    expect(await kept()).toEqual([0, null, 0]);
  }),
);

test('a call that ends during the write leaves nothing', () =>
  withSession(async ({ storage, kept }) => {
    let checks = 0;
    await expect(
      storage.saveHeardCallAnswer({ ...input, current: () => ++checks < 2 }),
    ).rejects.toThrow('no longer owns');
    expect(checks).toBe(2);
    expect(await kept()).toEqual([0, null, 0]);
  }));

test('removing the saved link also removes the text', () =>
  withSession(async ({ storage, database, kept }) => {
    await storage.saveHeardCallAnswer(input);
    await database.execute(
      'DELETE FROM saved_conversation_answer_refs WHERE artifact_id = ?',
      [input.id],
    );
    expect(await kept()).toEqual([0, null, 0]);
  }));

test('a hidden conversation hides the answer, and its removal deletes it', () =>
  withSession(async ({ storage, database, kept }) => {
    await storage.saveHeardCallAnswer(input);
    const hide = (hidden: number) =>
      database.execute(
        'UPDATE conversation_artifact_sessions SET hidden = ? WHERE id = ?',
        [hidden, input.owner.id],
      );
    await hide(1);
    expect(await kept()).toEqual([0, null, 1]);
    await hide(0);
    expect(await kept()).toEqual([1, text, 1]);
    await storage.deleteSession(input.owner.id);
    expect(await kept()).toEqual([0, null, 0]);
    const links = await database.execute(
      'SELECT artifact_id FROM saved_conversation_answer_refs',
    );
    expect(links.rows).toEqual([]);
  }));
