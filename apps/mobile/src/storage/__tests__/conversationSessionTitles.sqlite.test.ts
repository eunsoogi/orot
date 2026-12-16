import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import {
  readConversationSessionTitles,
  setupConversationArtifactTitles,
} from '../conversationSessionTitles';

const at = (minute: number) =>
  new Date(
    Date.parse('2026-10-01T00:00:00.000Z') + minute * 60_000,
  ).toISOString();
const photo = (n: number) => `photo-reply:${String(n).padStart(32, '0')}`;

async function setup(
  database: Parameters<typeof createConversationArtifactStorage>[0],
) {
  const storage = createConversationArtifactStorage(database);
  const generation = await storage.currentGeneration();
  for (const id of ['legacy', 'treatment', 'photo', 'caption', 'hidden'])
    await storage.createSession(id, generation);
  const artifact = (
    id: string,
    session: string,
    minute: number,
    json: object,
  ) =>
    database.execute(
      'INSERT INTO conversation_artifacts (id, session_id, created_at, result_json) VALUES (?, ?, ?, ?)',
      [id, session, at(minute), JSON.stringify(json)],
    );
  return { storage, artifact };
}
const read = (
  database: Parameters<typeof readConversationSessionTitles>[0],
  ids: readonly string[],
) =>
  readConversationSessionTitles(
    database,
    ids.map(id => ({ id, version: 0 })),
  ).then(titles => Object.fromEntries(titles));

test('titles come from the oldest shown question, never a treatment result, a stale version or a deleted row', async () => {
  await withMigratedDatabase(async ({ database }) => {
    const { artifact } = await setup(database);
    await artifact('l-1', 'legacy', 2, { question: 'Second' });
    await artifact('l-0', 'legacy', 1, { question: 'First legacy question' });
    await artifact('t-0', 'treatment', 1, {
      question: 'Treatment check',
      treatmentContext: {},
    });
    await artifact('t-1', 'treatment', 2, { question: 'After treatment' });
    await database.execute(
      "INSERT INTO conversation_direct_photo_replies (id, session_id, created_at, reply_text) VALUES (?, 'photo', ?, 'reply')",
      [photo(1), at(1)],
    );
    await database.execute(
      "INSERT INTO conversation_direct_photo_replies (id, session_id, created_at, reply_text, authored_caption) VALUES (?, 'caption', ?, 'reply', 'What is on this plate?')",
      [photo(2), at(1)],
    );
    // Five questions; the four oldest are deleted, beyond one read window.
    for (let n = 0; n < 5; n++)
      await artifact(`h-${n}`, 'hidden', n, { question: `Hidden ${n}` });
    for (let n = 0; n < 4; n++)
      await database.execute(
        'INSERT INTO conversation_deleted_artifacts (id) VALUES (?)',
        [`h-${n}`],
      );
    const ids = ['legacy', 'treatment', 'photo', 'caption', 'hidden'];
    expect(await read(database, ids)).toEqual({
      legacy: { kind: 'question', text: 'First legacy question' },
      treatment: { kind: 'question', text: 'After treatment' },
      photo: { kind: 'photo' },
      caption: { kind: 'question', text: 'What is on this plate?' },
      hidden: { kind: 'question', text: 'Hidden 4' },
    });
    // A request of another conversation version never titles this one.
    await database.execute(
      "INSERT INTO conversation_requests (id, session_id, session_version, question, created_at, status) VALUES ('r-0', 'legacy', 1, 'Other version', ?, 'interrupted')",
      [at(0)],
    );
    expect((await read(database, ['legacy'])).legacy).toEqual({
      kind: 'question',
      text: 'First legacy question',
    });

    // Deleting an answer deletes its title copy in the same statement.
    await database.execute(
      "DELETE FROM conversation_artifacts WHERE id = 'l-0'",
    );
    expect(
      (
        await database.execute(
          "SELECT id FROM conversation_artifact_titles WHERE id = 'l-0'",
        )
      ).rows,
    ).toEqual([]);
    expect((await read(database, ['legacy'])).legacy).toEqual({
      kind: 'question',
      text: 'Second',
    });
  });
});

test('existing answers get their title copy once when the copy is installed', async () => {
  await withMigratedDatabase(async ({ database }) => {
    const { artifact } = await setup(database);
    await artifact('l-0', 'legacy', 1, { question: 'Saved before upgrade' });
    await database.execute('DROP TABLE conversation_artifact_titles');
    await database.transaction(tx => setupConversationArtifactTitles(tx));
    expect((await read(database, ['legacy'])).legacy).toEqual({
      kind: 'question',
      text: 'Saved before upgrade',
    });
  });
});
