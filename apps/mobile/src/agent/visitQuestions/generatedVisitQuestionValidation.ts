import { reportSourceEdited } from '../../storage/savedReportSourceEdits';
import { resultsRestOnDeletedRecord } from '../../storage/restsOnDeletedRecord';
import { legacySummaryPeriodAvailable } from '../../storage/legacySummaryPeriodQuarantine';
import type { SqlExecutor, ManualHistoryRepository } from '@orot/storage';
import { validateDailyReportArtifact } from '../../storage/dailyReportArtifactValidation';
import { decodeSavedSymptomSummary } from '../../storage/symptomSummaryStorageCodec';
import { decodeConversationArtifact } from '../../storage/conversationArtifactCodec';
import { readResearchArtifact } from '../../storage/researchArtifactCodec';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import type { VisitQuestionEvidenceMetadata } from './evidence';
import { VisitQuestionRefusedError } from './saveRefusal';
import type { VisitQuestionEvidenceItem } from './taskContract';

/** The cited AI result was deleted, or it is not the version that was cited. */
export class GeneratedVisitSourceInvalidError extends VisitQuestionRefusedError {
  constructor(message: string, deleted = false) {
    super(deleted ? 'source_deleted' : 'evidence_changed', message);
  }
}

const summaryDeleted = async (sql: SqlExecutor, id: string) =>
  !(
    await sql.execute(
      'SELECT id FROM symptom_summary_runs WHERE id = ? LIMIT 1',
      [id],
    )
  ).rows.length;

/** A conversation that is hidden or wiped is gone for the person as well. */
const conversationDeleted = async (sql: SqlExecutor, id: string) =>
  !(
    await sql.execute(
      `SELECT a.id FROM conversation_artifacts a
       JOIN conversation_artifact_sessions s ON s.id = a.session_id AND s.hidden = 0
       JOIN conversation_artifact_generation g ON g.singleton = 1 AND s.generation = g.generation
       WHERE a.id = ?
       AND NOT EXISTS (SELECT 1 FROM conversation_deleted_artifacts d WHERE d.id = a.id)`,
      [id],
    )
  ).rows.length;

/** Recheck the exact generated parent inside the reviewed-question write transaction. */
export async function assertGeneratedVisitQuestionSource(
  item: VisitQuestionEvidenceItem,
  metadata: VisitQuestionEvidenceMetadata,
  sql?: SqlExecutor,
  manualHistory?: ManualHistoryRepository,
): Promise<void> {
  const source = metadata.generatedArtifactSource;
  const locator =
    typeof item.locator === 'object' &&
    item.locator !== null &&
    !Array.isArray(item.locator)
      ? (item.locator as Readonly<Record<string, unknown>>)
      : undefined;
  if (
    !sql ||
    !source ||
    source.id !== item.sourceId ||
    source.id !== item.evidenceId ||
    source.revision !== item.sourceRevision ||
    source.revision !== item.evidenceRevision ||
    locator?.kind !== 'generated_artifact' ||
    locator.type !== source.type ||
    (source.kind === 'generated_conversation') !==
      (source.type === 'conversation_turn') ||
    (source.kind === 'generated_research') !==
      (source.type === 'research_publication' ||
        source.type === 'research_web_explanation')
  )
    throw new GeneratedVisitSourceInvalidError(
      'The generated artifact parent is incomplete or invalid.',
    );
  if (source.kind === 'generated_research') {
    const saved = await readResearchArtifact(sql, source.id);
    const type =
      saved?.source.kind === 'publication'
        ? 'research_publication'
        : 'research_web_explanation';
    if (
      !saved ||
      type !== source.type ||
      fingerprint(saved) !== source.revision
    )
      throw new GeneratedVisitSourceInvalidError(
        'The saved research result changed or was removed.',
        !saved,
      );
    return;
  }
  if (source.kind === 'generated_summary') {
    if (source.type === 'daily_report') {
      if (!manualHistory)
        throw new GeneratedVisitSourceInvalidError(
          'Daily report source validation is unavailable.',
        );
      const daily = await validateDailyReportArtifact(
        sql,
        source.id,
        manualHistory,
      );
      if (!daily || daily.fingerprint !== source.revision)
        throw new GeneratedVisitSourceInvalidError(
          'The daily report changed or was removed.',
          await summaryDeleted(sql, source.id),
        );
      return;
    }
    const invalid = await sql.execute(
      'SELECT id FROM conversation_invalid_summaries WHERE id = ? LIMIT 1',
      [source.id],
    );
    const result = await sql.execute(
      'SELECT result_json FROM symptom_summary_runs WHERE id = ? LIMIT 1',
      [source.id],
    );
    const saved = decodeSavedSymptomSummary(result.rows[0]?.result_json);
    const type =
      saved?.analysis.presentation === 'symptom_summary'
        ? 'symptom_summary'
        : 'disease_possibilities';
    if (
      invalid.rows.length ||
      !saved ||
      saved.inputLineage !== 'complete' ||
      type !== source.type ||
      fingerprint(saved) !== source.revision
    )
      throw new GeneratedVisitSourceInvalidError(
        'The generated summary changed or was removed.',
        !result.rows.length,
      );
    if (!(await legacySummaryPeriodAvailable(sql, saved)))
      throw new GeneratedVisitSourceInvalidError(
        'The legacy summary must be regenerated.',
      );
    return;
  }
  const result = await sql.execute(
    `SELECT a.result_json, a.id, a.session_id, a.created_at
       FROM conversation_artifacts a
       JOIN conversation_artifact_sessions s ON s.id = a.session_id AND s.hidden = 0
       JOIN conversation_artifact_generation g ON g.singleton = 1 AND s.generation = g.generation
       WHERE a.id = ?
       AND NOT EXISTS (SELECT 1 FROM conversation_invalid_parents i WHERE i.id = a.id)
       AND NOT ${reportSourceEdited('generated_conversation', 'a.id', true)}
       AND NOT EXISTS (SELECT 1 FROM conversation_deleted_artifacts d WHERE d.id = a.id)`,
    [source.id],
  );
  const row = result.rows[0];
  const saved = decodeConversationArtifact(row?.result_json);
  if (
    !saved ||
    saved.id !== row?.id ||
    saved.sessionId !== row?.session_id ||
    saved.createdAt !== row?.created_at ||
    saved.citations === undefined ||
    fingerprint(saved) !== source.revision
  )
    throw new GeneratedVisitSourceInvalidError(
      'The generated conversation changed or was removed.',
      await conversationDeleted(sql, source.id),
    );
  return;
}

/** For a save: nor may the result, or any result it was built on, rest on a
 * record that was deleted, also while that deletion is not finished. The person
 * reads the same text as when the finished deletion closed the result. */
export async function assertSavableGeneratedVisitSource(
  item: VisitQuestionEvidenceItem,
  metadata: VisitQuestionEvidenceMetadata,
  sql?: SqlExecutor,
  manualHistory?: ManualHistoryRepository,
): Promise<void> {
  await assertGeneratedVisitQuestionSource(item, metadata, sql, manualHistory);
  const source = metadata.generatedArtifactSource!;
  if (await resultsRestOnDeletedRecord(sql!, [source]))
    throw new GeneratedVisitSourceInvalidError(
      'The saved result rests on a deleted record.',
      source.kind === 'generated_research',
    );
}
