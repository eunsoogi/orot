import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import {
  sessionFixture,
  signal,
  withPromptCheckpointFile,
} from '../testSupport/promptCheckpointSessions';
import { createHealthEvidenceTestDatabase } from '../../healthEvidence/testSupport/localEvidenceTestSupport';
import {
  captionsOf,
  longCall,
  saveCall,
  spoken,
} from '../../aiFeatures/integration/testSupport/savedCallFixture';

const table = 'conversation_voice_observed_captions';

test('opening a database from the earlier build keeps its captions and accepts a long call', async () => {
  await withPromptCheckpointFile(async path => {
    const early = await sessionFixture(path);
    const { database } = early.fixture;
    const id = 'live-10-1';
    const saved = captionsOf(id, [
      ['user', '예전에 저장한'],
      ['user', ' 자막'],
      ['assistant', '그대로'],
    ]);
    // Rebuild the exact earlier table, its triggers and one row saved by it.
    await saveCall(early, id, 1);
    await database.execute(`DROP TABLE ${table}`);
    await database.execute(
      `CREATE TABLE ${table} (session_id TEXT NOT NULL, marker_id TEXT NOT NULL, caption_json TEXT NOT NULL CHECK (length(caption_json) BETWEEN 1 AND 24000), PRIMARY KEY (session_id, marker_id)) WITHOUT ROWID`,
    );
    const row = [early.session.id, `voice-end:${id}`, JSON.stringify(saved)];
    await database.execute(`INSERT INTO ${table} VALUES (?, ?, ?)`, row);
    for (const added of [
      'call_origins',
      'deliveries',
      'delivery_sources',
      'delivery_periods',
    ])
      await database.execute(`DROP TABLE conversation_voice_${added}`);
    early.fixture.close();

    const reopened = createHealthEvidenceTestDatabase(path);
    try {
      const target = {
        storage: createConversationArtifactStorage(reopened.database),
        session: early.session,
      };
      const read = async () =>
        (await target.storage.readEligiblePromptSession(
          target.session.id,
          0,
          signal,
        ))!;
      // The earlier build did not save what the assistant's words came from,
      // so a model reads only the person's own words. The row stays whole.
      expect(spoken(await read())).toEqual([['user', '예전에 저장한 자막']]);
      expect(
        (await reopened.database.execute(`SELECT * FROM ${table}`)).rows,
      ).toEqual([
        { session_id: row[0], marker_id: row[1], caption_json: row[2] },
      ]);
      const { lines } = longCall();
      await saveCall(target, 'live-20-2', 2, lines);
      expect(spoken((await read()).slice(1))).toEqual(lines);

      // Setup is settled: opening again changes neither schema nor rows.
      const schema = async () =>
        (await reopened.database.execute('PRAGMA schema_version')).rows;
      const before = await schema();
      await createConversationArtifactStorage(
        reopened.database,
      ).currentGeneration();
      expect(await schema()).toEqual(before);
      const leftovers = await reopened.database.execute(
        `SELECT name FROM sqlite_master WHERE name = '${table}_copy'`,
      );
      expect(leftovers.rows).toEqual([]);

      await reopened.database.execute(
        'DELETE FROM conversation_artifact_sessions WHERE id = ?',
        [target.session.id],
      );
      expect(
        (await reopened.database.execute(`SELECT * FROM ${table}`)).rows,
      ).toEqual([]);
    } finally {
      reopened.close();
    }
  });
});
