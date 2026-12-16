import { mergePhotoRows } from './conversationDirectPhotoReplies';
import type { ConversationHistoryPresentation } from './conversationArchivePresentationRow';
import type { SqlExecutor, SqlValue } from '@orot/storage';
import { attachmentArtifactSelection } from './removedAttachmentArtifact';

/** Authored-only history follows the session's physical lifetime even with foreign keys disabled. */
export async function setupRemovedMaterialQuestion(tx: SqlExecutor) {
  await tx.execute(`CREATE TABLE IF NOT EXISTS conversation_removed_material_questions (
    id TEXT PRIMARY KEY NOT NULL,
    session_id TEXT NOT NULL,
    generation INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    question TEXT NOT NULL
  ) WITHOUT ROWID`);
  await tx.execute(`CREATE INDEX IF NOT EXISTS conversation_removed_material_questions_session
    ON conversation_removed_material_questions(session_id)`);
  await tx.execute(`CREATE TRIGGER IF NOT EXISTS conversation_removed_material_questions_session_removed
    AFTER DELETE ON conversation_artifact_sessions BEGIN
      DELETE FROM conversation_removed_material_questions WHERE session_id=OLD.id;
    END`);
  await tx.execute(`CREATE TRIGGER IF NOT EXISTS conversation_removed_material_questions_clear
    AFTER UPDATE OF generation ON conversation_artifact_generation
    WHEN OLD.generation <> NEW.generation BEGIN
      DELETE FROM conversation_removed_material_questions;
    END`);
}

/** A plain committed checkpoint is ground truth. Never preserve a model answer,
 * a resumable request, or an input derived from an attachment. */
const authoredSelection = (
  exactSelection: string,
) => `SELECT r.id, r.session_id, s.generation, r.created_at, r.question
    FROM conversation_requests r
    JOIN conversation_artifact_sessions s ON s.id=r.session_id AND s.hidden=0 AND s.version=r.session_version
    JOIN conversation_artifacts answer ON answer.id=r.id AND answer.session_id=r.session_id AND answer.created_at=r.created_at
    JOIN conversation_completions c ON c.request_id=r.id AND c.session_id=r.session_id AND c.message_id=answer.id
    WHERE r.id IN (${exactSelection})
     AND r.status='completed' AND r.local_outcome_json IS NULL
     AND r.input_json IS NULL
    AND length(trim(r.question))>0
     AND CASE WHEN json_valid(answer.result_json) THEN json_extract(answer.result_json,'$.question')=r.question END
     AND NOT EXISTS (SELECT 1 FROM conversation_request_sources x WHERE x.request_id=r.id)
     AND NOT EXISTS (SELECT 1 FROM conversation_artifact_removed_sessions x WHERE x.id=s.id)`;

// Reuse the write predicate for the outer catalog artifact a. Never
// project question text, or grant a revision to an incomplete archive.
export function conversationRemovalVersion(tables: ReadonlySet<SqlValue>) {
  if (
    ![
      'conversation_requests',
      'conversation_completions',
      'conversation_request_sources',
      'conversation_artifact_removed_sessions',
      'conversation_removed_material_questions',
    ].every(name => tables.has(name))
  )
    return 'NULL';
  return `CASE WHEN EXISTS (${authoredSelection('SELECT a.id')})
    OR EXISTS (${attachmentArtifactSelection('SELECT a.id')})
    THEN json_array(s.id,s.version,s.generation) END`;
}

export async function canRetainRemovedMaterialQuestion(
  tx: SqlExecutor,
  selection: string,
  args: (string | number)[],
) {
  return (
    (await tx.execute(`SELECT 1 FROM (${authoredSelection(selection)})`, args))
      .rows.length === 1
  );
}

export async function saveRemovedMaterialQuestion(
  tx: SqlExecutor,
  selection: string,
  args: (string | number)[],
) {
  return (
    (
      await tx.execute(
        `INSERT INTO conversation_removed_material_questions (id,session_id,generation,created_at,question) ${authoredSelection(selection)}`,
        args,
      )
    ).rowsAffected === 1
  );
}

/** Used only within an already admitted current visible History session.
 * The same durable session can be undone without rebinding any old request. */
export const removedMaterialQuestionCurrent = `
    EXISTS (SELECT 1 FROM conversation_artifact_sessions qs
      JOIN conversation_artifact_generation qg ON qg.singleton=1 AND qg.generation=qs.generation
      WHERE qs.id=q.session_id AND qs.generation=q.generation AND qs.hidden=0)
    AND NOT EXISTS (SELECT 1 FROM conversation_artifact_removed_sessions x WHERE x.id=q.session_id)
    AND EXISTS (SELECT 1 FROM conversation_deleted_artifacts d WHERE d.id=q.id)
    AND NOT EXISTS (SELECT 1 FROM conversation_artifacts a WHERE a.id=q.id)
    AND NOT EXISTS (SELECT 1 FROM conversation_requests r WHERE r.id=q.id)
    AND NOT EXISTS (SELECT 1 FROM conversation_completions c WHERE c.request_id=q.id OR (c.message_id=q.id AND c.message_id<>c.request_id))`;

/** A successful SQL DELETE must have executed the existing replay and request cleanup triggers. */
export async function proveRemovedMaterialQuestion(
  tx: SqlExecutor,
  id: string,
  sessionId: string,
  generation: number,
  version: number,
  createdAt: string,
) {
  const proof = await tx.execute(
    `SELECT 1 FROM conversation_removed_material_questions q
      WHERE q.id=? AND q.session_id=? AND q.generation=? AND q.created_at=?
      AND EXISTS (SELECT 1 FROM conversation_artifact_sessions s WHERE s.id=q.session_id AND s.version=?)
      AND ${removedMaterialQuestionCurrent}`,
    [id, sessionId, generation, createdAt, version],
  );
  return proof.rows.length === 1;
}

/** This display projection never copies any prior answer metadata onto its authored row. */
export async function mergeDisplayOnlyHistoryRows<T>(
  tx: SqlExecutor,
  sessionId: string,
  ids: readonly string[],
  pending: Map<string, T>,
  project: (
    id: string,
    value: Record<string, unknown> | undefined,
    row: ConversationHistoryPresentation,
  ) => T | null,
) {
  await mergePhotoRows(tx, sessionId, ids, pending, project);
  const authored = await tx.execute(
    `SELECT q.id, q.created_at, q.question
    FROM conversation_removed_material_questions q
    JOIN json_each(?) ids ON ids.value = q.id
    WHERE q.session_id = ? AND ${removedMaterialQuestionCurrent}`,
    [JSON.stringify([...new Set(ids)]), sessionId],
  );
  for (const row of authored.rows) {
    if (
      typeof row.id !== 'string' ||
      pending.has(row.id) ||
      typeof row.question !== 'string' ||
      !row.question.trim() ||
      typeof row.created_at !== 'string' ||
      !Number.isFinite(Date.parse(row.created_at)) ||
      new Date(row.created_at).toISOString() !== row.created_at
    )
      continue;
    const projected = project(row.id, undefined, {
      status: 'authored',
      sessionId,
      id: row.id,
      createdAt: row.created_at,
      question: row.question,
    });
    if (projected !== null) pending.set(row.id, projected);
  }
}
