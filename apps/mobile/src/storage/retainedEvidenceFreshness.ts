import { reportSourceEdited } from './savedReportSourceEdits';
import { assertPlannedPeriodNotRemoved } from './boundPeriodRemovalPlan';
import { legacySummaryPeriodAvailable } from './legacySummaryPeriodQuarantine';
import { type SqlExecutor, type ManualHistoryRepository } from '@orot/storage';
import {
  isPeriodSummarySource,
  type SavedGeneratedConversationSource,
  type SavedGeneratedSummarySource,
  type SavedSummarySource,
} from '../diseaseHypotheses/savedSummaries';
import { fingerprint } from '../aiFeatures/integration/evidenceUtils';
import { RetainedSourceInvalidError } from '../aiFeatures/integration/retainedSourceError';
import { assertRetainedRecordsCurrent } from './retainedRecordFreshness';
import { validateDailyReportArtifact } from './dailyReportArtifactValidation';
import { assertSummaryPeriodCurrent } from './symptomSummaryPeriods';
import { decodeSavedSymptomSummary } from './symptomSummaryStorageCodec';
import { decodeConversationArtifact } from './conversationArtifactCodec';
import { readResearchArtifact } from './researchArtifactCodec';
import { assertSymptomPeriodAvailable } from './symptomSummaryQuarantine';
import {
  isVisitConversationSource,
  requireNonPhotoSources,
} from '../conversationTools/conversationArtifactSources';
import { assertVisitConversationSourceCurrent } from './visitConversationArtifactFreshness';
import {
  assertSelectedPatternAttachment,
  isSelectedPatternLocator,
} from './savedPatternAttachment';
import type { ReadOnlyPeriodValidation } from './readOnlyPeriodValidation';

interface Ancestry {
  readonly path: Set<string>;
  visited: number;
}

function enterAncestor(ancestry: Ancestry, key: string) {
  if (
    ancestry.path.has(key) ||
    ancestry.path.size >= 16 ||
    ++ancestry.visited > 128
  )
    throw new RetainedSourceInvalidError(
      'Generated artifact ancestry is cyclic or too large.',
    );
  ancestry.path.add(key);
}

async function assertGeneratedSummaryCurrent(
  tx: SqlExecutor,
  source: SavedGeneratedSummarySource,
  manualHistory: ManualHistoryRepository,
  ancestry: Ancestry,
  validatePeriod?: ReadOnlyPeriodValidation,
) {
  const key = `summary:${source.id}`;
  enterAncestor(ancestry, key);
  try {
    if (
      (source.reference.locator as { type?: unknown }).type === 'daily_report'
    ) {
      const daily = await validateDailyReportArtifact(
        tx,
        source.id,
        manualHistory,
        true,
      );
      if (!daily || daily.fingerprint !== source.revision)
        throw new RetainedSourceInvalidError(
          'The daily report changed or was removed.',
        );
      return;
    }
    const invalid = await tx.execute(
      'SELECT id FROM conversation_invalid_summaries WHERE id = ? LIMIT 1',
      [source.id],
    );
    const result = await tx.execute(
      'SELECT result_json FROM symptom_summary_runs WHERE id = ? LIMIT 1',
      [source.id],
    );
    const parent = decodeSavedSymptomSummary(result.rows[0]?.result_json);
    const type =
      parent?.analysis.presentation === 'symptom_summary'
        ? 'symptom_summary'
        : 'disease_possibilities';
    if (
      invalid.rows.length ||
      !parent ||
      parent.inputLineage !== 'complete' ||
      fingerprint(parent) !== source.revision ||
      (source.reference.locator as { type?: unknown }).type !== type
    )
      throw new RetainedSourceInvalidError(
        'The generated summary changed or was removed.',
      );
    if (!(await legacySummaryPeriodAvailable(tx, parent)))
      throw new RetainedSourceInvalidError(
        'The legacy summary must be regenerated.',
      );
    await assertRetainedEvidenceCurrent(
      tx,
      requireNonPhotoSources(parent.sources),
      manualHistory,
      false,
      ancestry,
      validatePeriod,
    );
  } finally {
    ancestry.path.delete(key);
  }
}

async function assertGeneratedConversationCurrent(
  tx: SqlExecutor,
  source: SavedGeneratedConversationSource,
  manualHistory: ManualHistoryRepository,
  ancestry: Ancestry,
  validatePeriod?: ReadOnlyPeriodValidation,
) {
  const key = `conversation:${source.id}`;
  enterAncestor(ancestry, key);
  try {
    if (isSelectedPatternLocator(source.reference.locator))
      return await assertSelectedPatternAttachment(
        tx,
        source.id,
        source.revision,
      );
    const result = await tx.execute(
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
    const parent = decodeConversationArtifact(row?.result_json);
    if (
      !parent ||
      parent.id !== row?.id ||
      parent.sessionId !== row?.session_id ||
      parent.createdAt !== row?.created_at ||
      parent.citations === undefined ||
      fingerprint(parent) !== source.revision
    )
      throw new RetainedSourceInvalidError(
        'The generated conversation changed or was removed.',
      );
    // A Visit Questions answer may rest on a meal or a sent photo. Each must
    // still be the cited one, as when the answer itself is read again.
    for (const cited of parent.sources.filter(isVisitConversationSource))
      await assertVisitConversationSourceCurrent(tx, cited);
    await assertRetainedEvidenceCurrent(
      tx,
      requireNonPhotoSources(
        parent.sources.filter(cited => !isVisitConversationSource(cited)),
      ),
      manualHistory,
      false,
      ancestry,
      validatePeriod,
    );
  } finally {
    ancestry.path.delete(key);
  }
}

/** Validate source revisions in the same transaction as the derived output write. */
export async function assertRetainedEvidenceCurrent(
  tx: SqlExecutor,
  sources: readonly SavedSummarySource[],
  manualHistory: ManualHistoryRepository,
  requireGeneration = true,
  ancestry: Ancestry = { path: new Set(), visited: 0 },
  validatePeriod?: ReadOnlyPeriodValidation,
  savedReportId?: string,
) {
  for (const source of sources) {
    if (isPeriodSummarySource(source)) {
      await assertSymptomPeriodAvailable(tx, source);
      await assertPlannedPeriodNotRemoved(tx, source);
      await (validatePeriod ?? assertSummaryPeriodCurrent)(
        tx,
        source,
        requireGeneration,
      );
      continue;
    }
    if ('kind' in source && source.kind === 'generated_summary') {
      await assertGeneratedSummaryCurrent(
        tx,
        source,
        manualHistory,
        ancestry,
        validatePeriod,
      );
      continue;
    }
    if ('kind' in source && source.kind === 'generated_conversation') {
      await assertGeneratedConversationCurrent(
        tx,
        source,
        manualHistory,
        ancestry,
        validatePeriod,
      );
      continue;
    }
    if ('kind' in source && source.kind === 'generated_research') {
      const key = `research:${source.id}`;
      enterAncestor(ancestry, key);
      try {
        const item = await readResearchArtifact(tx, source.id);
        const type =
          item?.source.kind === 'publication'
            ? 'research_publication'
            : 'research_web_explanation';
        if (
          !item ||
          fingerprint(item) !== source.revision ||
          (source.reference.locator as { type?: unknown }).type !== type
        )
          throw new RetainedSourceInvalidError(
            'The saved research result changed or was removed.',
          );
        await assertRetainedEvidenceCurrent(
          tx,
          item.inputSources,
          manualHistory,
          false,
          ancestry,
          validatePeriod,
        );
      } finally {
        ancestry.path.delete(key);
      }
      continue;
    }
    await assertRetainedRecordsCurrent(
      tx,
      source.records,
      manualHistory,
      source.reference,
      savedReportId,
    );
  }
}
