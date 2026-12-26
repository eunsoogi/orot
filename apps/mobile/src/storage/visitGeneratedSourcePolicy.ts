import {
  ensureSavedReportSourceEdits,
  reportSourceEdited,
} from './savedReportSourceEdits';
import { savedResultInUse } from './savedResultInUse';
import { fingerprint } from '../aiFeatures/integration/evidenceUtils';
import { decodeConversationArtifact } from './conversationArtifactCodec';
import { answerReduced } from './visitQuestionsTakenOut';
import type { SqlExecutor } from '@orot/storage';
import type { VisitQuestion } from '@orot/domain';
import {
  assertGeneratedVisitQuestionSource,
  GeneratedVisitSourceInvalidError,
} from '../agent/visitQuestions/generatedVisitQuestionValidation';

/** A quarantined generated parent must not reappear as prose in a prepared or official question. */
export async function visitGeneratedSourcesAvailable(
  tx: SqlExecutor,
  sources: VisitQuestion['generatedArtifactSources'],
) {
  for (const source of sources ?? []) {
    if (source.type === 'daily_report') continue; // Daily-report validity has its own calendar/lineage contract.
    try {
      await assertGeneratedVisitQuestionSource(
        {
          sourceKind: 'generated_artifact',
          sourceId: source.id,
          sourceRevision: source.revision,
          evidenceId: source.id,
          evidenceRevision: source.revision,
          locator: { kind: 'generated_artifact', type: source.type },
          effectiveTime: null,
          reviewState: 'unknown',
          content: '',
        },
        {
          sourceRecordIds: [],
          sourceRecordRevisions: [],
          sourceDates: [],
          generatedArtifactSource: source,
        },
        tx,
      );
    } catch (error) {
      if (!(error instanceof GeneratedVisitSourceInvalidError)) throw error;
      // Out of use, not quarantined: the saved question keeps its text, and
      // reusing this source still runs the full check that failed here.
      if (await outOfUse(tx, source)) continue;
      return false;
    }
  }
  return true;
}

/** Such a question is kept for display only. It used to be deleted, so model
 * evidence and tools must leave it out. */
export async function restsOnEditedSource(
  tx: SqlExecutor,
  sources: VisitQuestion['generatedArtifactSources'],
) {
  for (const source of sources ?? [])
    if (await outOfUse(tx, source)) return true;
  return false;
}

/** The earlier result was closed by an edited or deleted source, or it was
 * deleted, hidden or changed itself. */
async function outOfUse(
  tx: SqlExecutor,
  {
    kind,
    id,
    revision,
  }: NonNullable<VisitQuestion['generatedArtifactSources']>[number],
) {
  await ensureSavedReportSourceEdits(tx);
  const inUse = await savedResultInUse(tx);
  const { rows } = await tx.execute(
    `SELECT 1 WHERE ${reportSourceEdited(kind, '?1')} OR NOT ${inUse(kind, '?1')}`,
    [id],
  );
  return (
    rows.length > 0 ||
    (kind === 'generated_conversation'
      ? await reducedSince(tx, id, revision)
      : await rewritten(tx, kind, id))
  );
}

/** The person deleted some questions of this answer after the question here was
 * built on it. One that was built on the remaining answer stays in use. */
async function reducedSince(tx: SqlExecutor, id: string, revision: string) {
  const { rows } = await tx.execute(
    `SELECT a.result_json FROM conversation_artifacts a WHERE a.id = ?1 AND ${answerReduced('?1')}`,
    [id],
  );
  if (!rows.length) return false;
  const answer = decodeConversationArtifact(rows[0]!.result_json);
  return !answer || fingerprint(answer) !== revision;
}

/** The earlier summary or research was written again under its ID. The question
 * stays as it was saved. (`savedResultInUse` knows this of an answer.) */
async function rewritten(tx: SqlExecutor, kind: string, id: string) {
  const [table, key] =
    kind === 'generated_summary'
      ? ['conversation_invalid_summaries', 'id']
      : ['research_artifact_invalid', "'research-' || id"];
  const { rows } = await tx.execute(
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
    [table!],
  );
  if (!rows.length) return false;
  const marks = await tx.execute(`SELECT 1 FROM ${table} WHERE ${key} = ?`, [
    id,
  ]);
  return marks.rows.length > 0;
}
