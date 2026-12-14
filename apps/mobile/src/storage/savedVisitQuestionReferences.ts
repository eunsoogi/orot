import {
  createVisitQuestionsLinkBookmark,
  setupVisitQuestionLinkGuards,
} from './visitQuestionsLinkBookmark';
import { setupSavedBookmarkIncarnations } from './savedBookmarkIncarnations';
import {
  createArchivedVisitBookmarkAccess,
  type VisitBookmarkQuestion,
} from './archivedVisitBookmarkAccess';
import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { fingerprint } from '../aiFeatures/integration/evidenceUtils';
import { RetainedSourceInvalidError } from '../aiFeatures/integration/retainedSourceError';
import { visitQuestionsBookmarkTarget } from '../ragConversation/visitQuestionsBookmarkTarget';
import { decodeConversationArtifact } from './conversationArtifactCodec';
import { assertConversationArtifactCurrent } from './conversationArtifactFreshness';
import { savedReportAccessWithdrawn } from './savedReportDisplayAccess';
import { withWritePeriodCalculations } from './writePeriodCalculationScope';

type Current = () => boolean;
/** Pin the existing report revision. Keep no editable question rows or report body here. */
export async function setupSavedVisitQuestionReferences(tx: SqlExecutor) {
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS saved_visit_question_refs (artifact_id TEXT PRIMARY KEY NOT NULL, revision TEXT NOT NULL, saved_at TEXT NOT NULL)',
  );
  await setupSavedBookmarkIncarnations(tx, 'visit_questions');
  await tx.execute(`CREATE TRIGGER IF NOT EXISTS saved_visit_question_removed
    AFTER DELETE ON conversation_artifacts BEGIN
      DELETE FROM saved_visit_question_refs WHERE artifact_id = OLD.id;
    END`);
  await tx.execute(`CREATE TRIGGER IF NOT EXISTS saved_visit_question_changed
    AFTER UPDATE OF result_json ON conversation_artifacts
    WHEN NEW.result_json IS NOT OLD.result_json BEGIN
      DELETE FROM saved_visit_question_refs WHERE artifact_id = OLD.id;
    END`);
  await setupVisitQuestionLinkGuards(tx);
}

const original = `JOIN conversation_artifact_sessions s ON s.id = a.session_id AND s.hidden = 0
  JOIN conversation_artifact_generation g ON g.singleton = 1 AND g.generation = s.generation
  JOIN conversation_completions c ON c.message_id = a.id AND c.request_id = a.id AND c.session_id = s.id
  JOIN conversation_requests r ON r.id = c.request_id AND r.session_id = s.id AND r.session_version = s.version
  WHERE r.status = 'completed' AND r.input_json IS NULL AND r.interruption_reason IS NULL
    AND NOT EXISTS (SELECT 1 FROM conversation_deleted_artifacts WHERE id = a.id)
    AND NOT EXISTS (SELECT 1 FROM conversation_artifact_removed_sessions WHERE id = s.id)
    AND NOT EXISTS (SELECT 1 FROM conversation_invalid_parents WHERE id = a.id)`;
const catalog = `FROM saved_visit_question_refs b JOIN conversation_artifacts a ON a.id = b.artifact_id ${original}`;

export function createSavedVisitQuestionReferences(
  database: SqlDatabase,
  ensure: () => Promise<void>,
  isCurrentDatabase: (owner: SqlDatabase) => boolean = () => false,
) {
  const exists = async () =>
    (
      await database.execute(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'saved_visit_question_refs'",
      )
    ).rows.length > 0;
  const resolve = async (
    tx: SqlExecutor,
    row: Record<string, unknown> | undefined,
    id: string,
    current: Current,
    savedDisplay = false,
  ) => {
    const a = decodeConversationArtifact(row?.result_json);
    const v = a?.visitQuestions;
    if (
      !current() ||
      !a ||
      !v ||
      a.id !== id ||
      a.sessionId !== row?.session_id ||
      a.createdAt !== row?.created_at ||
      a.status !== 'complete' ||
      a.entryIntent ||
      a.healthSummary ||
      a.dailyReport ||
      a.treatmentContext ||
      a.submittedInput
    )
      return null;
    const target = visitQuestionsBookmarkTarget(v.appointmentId, v.candidates);
    if (!target) return null;
    if (savedDisplay) {
      if (await savedReportAccessWithdrawn(tx, a.id)) return null;
    } else
      try {
        await withWritePeriodCalculations(tx, validate =>
          assertConversationArtifactCurrent(tx, database, a, false, validate),
        );
      } catch (error) {
        if (error instanceof RetainedSourceInvalidError) return null;
        throw error;
      }
    if (!current()) return null;
    return {
      target,
      revision: fingerprint(a),
      questions: v.candidates.map(c => ({
        id: c.identity!.id,
        questionText: c.questionText,
        rationale: c.rationale,
        priority: c.priority,
      })),
    };
  };
  async function bookmarkVisitQuestions(
    input: {
      artifactId: string;
      displayed: string;
      lease: { id: string; version: number };
      current: Current;
    },
    archived?: {
      readonly serialized: string;
      readonly confirmProtected: () => Promise<boolean>;
    },
  ) {
    if (!input.current()) return false;
    await ensure();
    let saved = false;
    await database.transaction(async tx => {
      if (!input.current()) return;
      const row = (
        await tx.execute(
          `SELECT a.result_json, a.session_id, a.created_at FROM conversation_artifacts a ${original} AND a.id = ? AND s.id = ? AND s.version = ?${archived ? ' AND r.created_at = a.created_at' : ''}`,
          [input.artifactId, input.lease.id, input.lease.version],
        )
      ).rows[0];
      // A cold confirmation consumes exactly the archive bytes that were shown, not an editable question state.
      if (archived && row?.result_json !== archived.serialized) return;
      const result = await resolve(tx, row, input.artifactId, input.current);
      if (!result || result.target !== input.displayed || !input.current())
        return;
      await setupSavedVisitQuestionReferences(tx);
      await tx.execute(
        'INSERT INTO saved_visit_question_refs VALUES (?, ?, ?) ON CONFLICT(artifact_id) DO NOTHING',
        [input.artifactId, result.revision, new Date().toISOString()],
      );
      if (
        archived &&
        (!(await archived.confirmProtected()) || !input.current())
      )
        throw new RetainedSourceInvalidError(
          'The visit preview lost native protection.',
        );
      const pin = (
        await tx.execute(
          archived
            ? `SELECT b.revision, a.result_json, a.session_id, a.created_at ${catalog}
               AND a.id = ? AND s.id = ? AND s.version = ? AND r.created_at = a.created_at`
            : `SELECT b.revision ${catalog} AND a.id = ?`,
          archived
            ? [input.artifactId, input.lease.id, input.lease.version]
            : [input.artifactId],
        )
      ).rows[0];
      const unchanged =
        !archived ||
        (pin?.result_json === archived.serialized &&
          (await resolve(tx, pin, input.artifactId, input.current))
            ?.revision === result.revision);
      if (pin?.revision !== result.revision || !unchanged || !input.current())
        throw new RetainedSourceInvalidError(
          'The displayed visit report moved before saving.',
        );
      tx.commit();
      saved = true;
    });
    return saved;
  }
  const bookmarkAutomaticVisitQuestions = createVisitQuestionsLinkBookmark({
    database,
    ensure,
    isCurrentDatabase,
    originalSql: original,
    catalogSql: catalog,
    setupTables: setupSavedVisitQuestionReferences,
    resolve,
  });
  return {
    bookmarkAutomaticVisitQuestions,
    bookmarkVisitQuestions: (i: Parameters<typeof bookmarkVisitQuestions>[0]) =>
      bookmarkVisitQuestions(i),
    ...createArchivedVisitBookmarkAccess(
      database,
      original,
      (tx, row, id, current) => resolve(tx, row, id, current, true),
      bookmarkVisitQuestions,
    ),
    async listSavedVisitQuestionReferences() {
      if (!(await exists())) return [];
      const visible: Array<{
        artifactId: string;
        savedAt: string;
        reportKind: 'visit_questions';
      }> = [];
      await database.transaction(async tx => {
        const { rows } = await tx.execute(
          `SELECT b.artifact_id, b.saved_at, b.revision, a.result_json, a.session_id, a.created_at ${catalog} ORDER BY b.saved_at DESC, b.artifact_id`,
        );
        for (const r of rows) {
          const id = typeof r.artifact_id === 'string' ? r.artifact_id : '';
          const at = typeof r.saved_at === 'string' ? r.saved_at : '';
          const rev = typeof r.revision === 'string' ? r.revision : '';
          if (
            !id ||
            !Number.isFinite(Date.parse(at)) ||
            !rev ||
            (await resolve(tx, r, id, () => true, true))?.revision !== rev
          )
            continue;
          visible.push({
            artifactId: id,
            savedAt: at,
            reportKind: 'visit_questions',
          });
        }
      });
      return visible;
    },
    async readSavedVisitQuestionReference(
      artifactId: string,
      current: Current,
      onRevision?: (value: string) => void,
    ): Promise<readonly VisitBookmarkQuestion[] | null> {
      if (!current() || !(await exists())) return null;
      let result: readonly VisitBookmarkQuestion[] | null = null;
      await database.transaction(async tx => {
        if (!current()) return;
        const row = (
          await tx.execute(
            `SELECT a.result_json, a.session_id, a.created_at, b.revision ${catalog} AND a.id = ?`,
            [artifactId],
          )
        ).rows[0];
        const res = await resolve(tx, row, artifactId, current, true);
        if (!res || res.revision !== row?.revision || !current()) return;
        onRevision?.(res.revision);
        result = res.questions.map(({ id, questionText, rationale }) => ({
          id,
          questionText,
          rationale,
        }));
      });
      return current() ? result : null;
    },
  };
}
