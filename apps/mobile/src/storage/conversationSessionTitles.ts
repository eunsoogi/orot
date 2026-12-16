import type { SqlExecutor } from '@orot/storage';
import { suppressExplicitlyRemovedHistory } from './conversationHistoryDisplayAncestorFence';
import { isDirectPhotoReplyText } from './conversationDirectPhotoReplies';
import { removedMaterialQuestionCurrent } from './removedMaterialQuestion';
import { replaceTriggerDefinition } from './triggerDefinition';
import { treatmentArtifactPredicate } from './treatmentSessionIdentity';

/** The saved title source of one conversation: its oldest shown question, or
 * a photo the user sent without a caption. */
export type SavedSessionTitle =
  | { readonly kind: 'question'; readonly text: string }
  | { readonly kind: 'photo' };

/** Characters a conversation title keeps, as for a live first question. */
export const savedSessionTitleLength = 36;
const window = 4;
const photoId = /^photo-reply:[0-9a-f]{32}$/u;

// A saved answer without a request keeps its question only in its result.
// Copy the title part when the artifact is written, so History never reads a
// result; the copy is replaced and deleted by the same statement as its row.
const titleOf = (row: 'NEW') =>
  `DELETE FROM conversation_artifact_titles WHERE id = ${row}.id;
   INSERT INTO conversation_artifact_titles (id, question, treatment)
   SELECT a.id, CASE WHEN json_valid(a.result_json) AND json_type(a.result_json, '$.question') = 'text'
       THEN substr(json_extract(a.result_json, '$.question'), 1, ${savedSessionTitleLength}) END,
     CASE WHEN ${treatmentArtifactPredicate} THEN 1 ELSE 0 END
   FROM conversation_artifacts a WHERE a.id = ${row}.id;`;

/** Install the per-answer title copy. Existing answers are copied once. */
export async function setupConversationArtifactTitles(tx: SqlExecutor) {
  const existing = await tx.execute(
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'conversation_artifact_titles'",
  );
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS conversation_artifact_titles (id TEXT PRIMARY KEY NOT NULL, question TEXT, treatment INTEGER NOT NULL) WITHOUT ROWID',
  );
  if (!existing.rows.length)
    await tx.execute(
      `INSERT INTO conversation_artifact_titles (id, question, treatment)
       SELECT a.id, CASE WHEN json_valid(a.result_json) AND json_type(a.result_json, '$.question') = 'text'
           THEN substr(json_extract(a.result_json, '$.question'), 1, ${savedSessionTitleLength}) END,
         CASE WHEN ${treatmentArtifactPredicate} THEN 1 ELSE 0 END
       FROM conversation_artifacts a`,
    );
  for (const sql of [
    `CREATE TRIGGER conversation_artifact_titles_insert AFTER INSERT ON conversation_artifacts BEGIN ${titleOf('NEW')} END`,
    `CREATE TRIGGER conversation_artifact_titles_update AFTER UPDATE ON conversation_artifacts BEGIN DELETE FROM conversation_artifact_titles WHERE id = OLD.id; ${titleOf('NEW')} END`,
    'CREATE TRIGGER conversation_artifact_titles_delete AFTER DELETE ON conversation_artifacts BEGIN DELETE FROM conversation_artifact_titles WHERE id = OLD.id; END',
  ])
    await replaceTriggerDefinition(tx, sql);
}

const shown = (
  id: string,
) => `NOT EXISTS (SELECT 1 FROM conversation_deleted_artifacts x WHERE x.id = ${id})
  AND NOT EXISTS (SELECT 1 FROM conversation_invalid_parents x WHERE x.id = ${id})`;
const sourcesKept = (
  id: string,
) => `NOT EXISTS (SELECT 1 FROM conversation_request_sources x
  JOIN conversation_request_removed_sources m ON m.id = x.source_id WHERE x.request_id = ${id})`;

// The rows History shows as a question, with the same deletion, withdrawal and
// version checks as the saved display reader. Only question text is selected:
// never an answer body or a stored result.
// Reads return rows only for a statement that starts with SELECT.
const candidates = `SELECT * FROM (WITH listed(id, version) AS (
    SELECT json_extract(value, '$.id'), json_extract(value, '$.version') FROM json_each(?)
  ), cand(session_id, id, created_at, question, generated, photo) AS (
    SELECT a.session_id, a.id, a.created_at, substr(r.question, 1, ${savedSessionTitleLength}), 1, 0
    FROM listed l JOIN conversation_artifacts a ON a.session_id = l.id
    JOIN conversation_requests r ON r.id = a.id AND r.session_id = a.session_id
      AND r.session_version = l.version AND r.created_at = a.created_at
    LEFT JOIN conversation_completions c ON c.request_id = a.id
    WHERE ((r.status = 'completed' AND c.session_id = a.session_id AND c.message_id = a.id)
        OR (r.status = 'interrupted' AND c.request_id IS NULL))
      AND NOT EXISTS (SELECT 1 FROM conversation_artifact_titles t WHERE t.id = a.id AND t.treatment = 1)
      AND ${shown('a.id')} AND ${sourcesKept('a.id')}
    UNION ALL
    SELECT a.session_id, a.id, a.created_at, t.question, 1, 0
    FROM listed l JOIN conversation_artifacts a ON a.session_id = l.id
    JOIN conversation_artifact_titles t ON t.id = a.id AND t.treatment = 0
    WHERE NOT EXISTS (SELECT 1 FROM conversation_requests r WHERE r.id = a.id)
      AND NOT EXISTS (SELECT 1 FROM conversation_completions c WHERE c.request_id = a.id)
      AND NOT EXISTS (SELECT 1 FROM conversation_request_identities x WHERE x.id = a.id)
      AND ${shown('a.id')} AND ${sourcesKept('a.id')}
    UNION ALL
    SELECT r.session_id, r.id, r.created_at, substr(r.question, 1, ${savedSessionTitleLength}), 0, 0
    FROM listed l JOIN conversation_requests r ON r.session_id = l.id AND r.session_version = l.version
    WHERE (r.status = 'interrupted' OR (r.status = 'completed' AND r.input_json IS NULL
        AND json_valid(r.local_outcome_json) AND json_extract(r.local_outcome_json, '$.kind') = 'visit-goal'))
      AND NOT EXISTS (SELECT 1 FROM conversation_artifacts a WHERE a.id = r.id)
      AND NOT EXISTS (SELECT 1 FROM conversation_completions c WHERE c.request_id = r.id)
      AND ${shown('r.id')} AND ${sourcesKept('r.id')}
    UNION ALL
    SELECT q.session_id, q.id, q.created_at, substr(q.question, 1, ${savedSessionTitleLength}), 0, 0
    FROM listed l JOIN conversation_removed_material_questions q ON q.session_id = l.id
    WHERE ${removedMaterialQuestionCurrent}
    UNION ALL
    SELECT p.session_id, p.id, p.created_at, p.authored_caption, 0, 1
    FROM listed l JOIN conversation_direct_photo_replies p ON p.session_id = l.id
    WHERE ${shown('p.id')}
  ), ranked AS (
    SELECT *, ROW_NUMBER() OVER (PARTITION BY session_id ORDER BY created_at, id) AS n
    FROM cand WHERE length(trim(coalesce(question, ''))) > 0 OR photo = 1
  ) SELECT session_id, id, question, generated, photo FROM ranked
  WHERE n > ? AND n <= ? ORDER BY session_id, n)`;

/** Read each listed conversation's title source in a bounded number of
 * statements, independent of how many conversations are saved. A deleted or
 * withdrawn question is never selected, so its text cannot remain a title. */
export async function readConversationSessionTitles(
  tx: SqlExecutor,
  sessions: readonly { readonly id: string; readonly version: number }[],
) {
  const titles = new Map<string, SavedSessionTitle>();
  let open = sessions.filter(
    (item, index) =>
      sessions.findIndex(other => other.id === item.id) === index,
  );
  for (let offset = 0; open.length; offset += window) {
    const { rows } = await tx.execute(candidates, [
      JSON.stringify(open.map(({ id, version }) => ({ id, version }))),
      offset,
      offset + window,
    ]);
    const hidden = new Set(
      await suppressExplicitlyRemovedHistory(
        tx,
        rows.flatMap(row =>
          row.generated === 1 && typeof row.id === 'string' ? [row.id] : [],
        ),
      ),
    );
    const counts = new Map<string, number>();
    for (const row of rows) {
      const sessionId = row.session_id;
      if (typeof sessionId !== 'string' || typeof row.id !== 'string') continue;
      counts.set(sessionId, (counts.get(sessionId) ?? 0) + 1);
      if (titles.has(sessionId) || hidden.has(row.id)) continue;
      if (row.photo === 1) {
        if (!photoId.test(row.id)) continue;
        titles.set(
          sessionId,
          isDirectPhotoReplyText(row.question)
            ? {
                kind: 'question',
                text: row.question.slice(0, savedSessionTitleLength),
              }
            : { kind: 'photo' },
        );
      } else if (typeof row.question === 'string' && row.question.trim())
        titles.set(sessionId, {
          kind: 'question',
          text: row.question.slice(0, savedSessionTitleLength),
        });
    }
    // Look further only where every candidate so far was hidden.
    open = open.filter(
      item => !titles.has(item.id) && counts.get(item.id) === window,
    );
  }
  return titles;
}
