import type { SqlDatabase } from '@orot/storage';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { openMigratedConnection } from '../../../test-support/withMigratedDatabase';
import { createHealthEvidenceTestDatabase } from '../../healthEvidence/testSupport/localEvidenceTestSupport';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { setup } from '../../storage/testSupport/conversationHistoryDisplayFixture';
import { savedHealthPattern } from '../../storage/testSupport/savedHealthPatternFixture';

type Fixture = Awaited<ReturnType<typeof setup>>;
export const patternAnswer = 'Synthetic text of the marked comparison';

export const savePattern = (f: Fixture, id = 'pattern') =>
  f.save(id, {
    answer: patternAnswer,
    healthPattern: savedHealthPattern,
    sources: [f.personal],
    citations: [f.personal.reference],
  });

export const markPattern = (db: SqlDatabase) =>
  db.execute("INSERT INTO conversation_invalid_parents VALUES ('pattern')");
const rewrite = (db: SqlDatabase) =>
  db.execute(
    "UPDATE conversation_artifacts SET result_json = json_set(result_json, '$.modelId', 'synthetic-rewritten') WHERE id = 'pattern'",
  );

/** The rewrite rule of the first build that saved a comparison. Opening the
 * database again installs the current rule. */
async function rewriteInFirstBuild(db: SqlDatabase) {
  const descendants = `WITH RECURSIVE descendants(id) AS (
    SELECT artifact_id FROM conversation_artifact_sources WHERE record_kind = 'generated_conversation' AND record_id = OLD.id
    UNION SELECT s.artifact_id FROM conversation_artifact_sources s JOIN descendants d ON s.record_kind = 'generated_conversation' AND s.record_id = d.id
  ) SELECT id FROM descendants`;
  await db.execute('DROP TRIGGER conversation_parent_update');
  await db.execute(`CREATE TRIGGER conversation_parent_update AFTER UPDATE ON conversation_artifacts
    WHEN OLD.id IS NOT NEW.id OR OLD.session_id IS NOT NEW.session_id OR OLD.created_at IS NOT NEW.created_at OR OLD.result_json IS NOT NEW.result_json BEGIN
      INSERT INTO conversation_invalid_parents (id) SELECT OLD.id WHERE NOT EXISTS (SELECT 1 FROM conversation_invalid_parents WHERE id = OLD.id);
      INSERT INTO conversation_deleted_artifacts (id) SELECT DISTINCT d.id FROM (${descendants}) d WHERE NOT EXISTS (SELECT 1 FROM conversation_deleted_artifacts x WHERE x.id = d.id);
      DELETE FROM conversation_artifacts WHERE id IN (${descendants}); END`);
  await rewrite(db);
}

/** Every way that a stored comparison can carry the mark. No path in the app
 * produces one, so the synthetic database is changed directly. */
export const markedPatternStates = [
  ['only marked', markPattern],
  ['rewritten under the current rule', rewrite],
  ['rewritten under the rule of the first build', rewriteInFirstBuild],
] as const;

/** The stored answers and their marks, exactly as they are on disk. */
export const storedAnswers = async (db: SqlDatabase) => ({
  answers: (
    await db.execute('SELECT * FROM conversation_artifacts ORDER BY id')
  ).rows,
  marks: (
    await db.execute('SELECT id FROM conversation_invalid_parents ORDER BY id')
  ).rows,
});

/** Save a comparison and another one, close the first, and run on the same
 * file after it was closed and opened again. */
export async function withReopenedPattern(
  close: (db: SqlDatabase) => Promise<unknown>,
  run: (
    db: SqlDatabase,
    storage: ReturnType<typeof createConversationArtifactStorage>,
    before: Awaited<ReturnType<typeof storedAnswers>>,
  ) => Promise<void>,
) {
  const directory = mkdtempSync(join(tmpdir(), 'marked-pattern-'));
  const path = join(directory, 'synthetic.sqlite');
  try {
    const f = await setup(path);
    let before: Awaited<ReturnType<typeof storedAnswers>>;
    try {
      await savePattern(f);
      await f.save('other', {
        answer: 'Synthetic text of the other comparison',
        healthPattern: savedHealthPattern,
        sources: [f.personal],
        citations: [f.personal.reference],
      });
      await close(f.db);
      before = await storedAnswers(f.db);
    } finally {
      f.close();
    }
    const next = await openMigratedConnection(
      createHealthEvidenceTestDatabase(path),
    );
    try {
      const storage = createConversationArtifactStorage(next.database);
      await storage.currentGeneration();
      await run(next.database, storage, before);
    } finally {
      next.close();
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
