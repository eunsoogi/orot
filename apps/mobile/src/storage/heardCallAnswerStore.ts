import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { UnwrittenSaveError } from './unwrittenSave';
import {
  setupConversationAnswerMemory,
  type createConversationAnswerMemory,
} from './conversationAnswerMemoryStore';

export type HeardCallAnswer = Readonly<{
  /** One answer of one call. A repeated save carries the same ID. */
  id: string;
  owner: Readonly<{ id: string; version: number }>;
  /** The app's caption text of the answer, unchanged. */
  answer: string;
  /** The call still owns the user's approval of this text. */
  current: () => boolean;
}>;

/** An answer spoken on a call has no stored original, so the approved caption
 * text is kept here as one. Its link stays in the shared table of saved
 * answers; removing the link or the conversation removes the text too.
 *
 * Startup installs this. Creating it with the first save would move the schema
 * version and refuse every saved report that is already listed. */
export async function setupHeardCallAnswers(tx: SqlExecutor) {
  await setupConversationAnswerMemory(tx);
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS heard_call_answers (id TEXT PRIMARY KEY NOT NULL, session_id TEXT NOT NULL, answer TEXT NOT NULL) WITHOUT ROWID',
  );
  await tx.execute(`CREATE TRIGGER IF NOT EXISTS heard_call_answer_unlinked
    AFTER DELETE ON saved_conversation_answer_refs BEGIN
      DELETE FROM heard_call_answers WHERE id = OLD.artifact_id;
    END`);
  await tx.execute(`CREATE TRIGGER IF NOT EXISTS heard_call_answer_session_removed
    AFTER DELETE ON conversation_artifact_sessions BEGIN
      DELETE FROM saved_conversation_answer_refs WHERE artifact_id IN
        (SELECT id FROM heard_call_answers WHERE session_id = OLD.id);
      DELETE FROM heard_call_answers WHERE session_id = OLD.id;
    END`);
}

const openSession = `SELECT 1 FROM conversation_artifact_sessions s
  JOIN conversation_artifact_generation g ON g.singleton = 1 AND g.generation = s.generation
  WHERE s.id = ? AND s.version = ? AND s.hidden = 0
    AND NOT EXISTS (SELECT 1 FROM conversation_artifact_removed_sessions WHERE id = s.id)`;

/** Commit the text and its link together. True only for a committed save; a
 * repeat of the same save finds the first one and writes nothing. */
async function save(
  database: SqlDatabase,
  { id, owner, answer, current }: HeardCallAnswer,
): Promise<boolean> {
  let saved = false;
  await database.transaction(async tx => {
    const requireOwner = async () => {
      const open = await tx.execute(openSession, [owner.id, owner.version]);
      if (!open.rows.length || !current())
        throw new UnwrittenSaveError('The call no longer owns this save.');
    };
    if (!answer.trim()) throw new Error('The answer has no text.');
    await requireOwner();
    await tx.execute(
      'INSERT INTO heard_call_answers (id, session_id, answer) VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING',
      [id, owner.id, answer],
    );
    await tx.execute(
      'INSERT INTO saved_conversation_answer_refs (artifact_id, saved_at) VALUES (?, ?) ON CONFLICT(artifact_id) DO NOTHING',
      [id, new Date().toISOString()],
    );
    const kept = await tx.execute(
      `SELECT 1 FROM heard_call_answers a JOIN saved_conversation_answer_refs b ON b.artifact_id = a.id
       WHERE a.id = ? AND a.session_id = ? AND a.answer = ?`,
      [id, owner.id, answer],
    );
    if (!kept.rows.length) throw new Error('The answer was not kept.');
    // Leave no gap between the last owner check and the commit.
    await requireOwner();
    tx.commit();
    saved = true;
  });
  return saved;
}

/** The saved call answers of conversations the user can still open. */
const visible = `FROM heard_call_answers a
  JOIN saved_conversation_answer_refs b ON b.artifact_id = a.id
  JOIN conversation_artifact_sessions s ON s.id = a.session_id AND s.hidden = 0
  JOIN conversation_artifact_generation g ON g.singleton = 1 AND g.generation = s.generation
  WHERE NOT EXISTS (SELECT 1 FROM conversation_artifact_removed_sessions WHERE id = s.id)`;

/** Every database the app opens has the table from startup. Readers also run on
 * a standalone storage adapter, which has saved links but no app startup. */
async function hasHeardCallAnswers(sql: SqlExecutor) {
  const table = await sql.execute(
    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='heard_call_answers'",
  );
  return table.rows.length > 0;
}

/** Add the answers heard on calls to the saved links to stored answers, so
 * every reader of saved answers lists, opens and removes both alike. */
export function createHeardCallAnswers(
  database: SqlDatabase,
  ensure: () => Promise<void>,
  ownsDatabase: () => boolean,
  stored: Pick<
    ReturnType<typeof createConversationAnswerMemory>,
    'listSavedConversationAnswers' | 'readSavedConversationAnswer'
  >,
) {
  return {
    async saveHeardCallAnswer(input: HeardCallAnswer) {
      await ensure();
      const current = () => ownsDatabase() && input.current();
      return save(database, { ...input, current });
    },
    async listSavedConversationAnswers() {
      const links = await stored.listSavedConversationAnswers();
      if (!(await hasHeardCallAnswers(database))) return links;
      const { rows } = await database.execute(
        `SELECT b.artifact_id, b.saved_at ${visible}`,
      );
      const heard = rows.map(row => ({
        artifactId: String(row.artifact_id),
        savedAt: String(row.saved_at),
      }));
      return [...links, ...heard].sort(
        (a, b) =>
          b.savedAt.localeCompare(a.savedAt) ||
          a.artifactId.localeCompare(b.artifactId),
      );
    },
    async readSavedConversationAnswer(id: string, current: () => boolean) {
      if (!current()) return null;
      if (await hasHeardCallAnswers(database)) {
        const { rows } = await database.execute(
          `SELECT a.answer ${visible} AND a.id = ?`,
          [id],
        );
        if (!current()) return null;
        if (typeof rows[0]?.answer === 'string') return rows[0].answer;
      }
      return stored.readSavedConversationAnswer(id, current);
    },
  };
}
