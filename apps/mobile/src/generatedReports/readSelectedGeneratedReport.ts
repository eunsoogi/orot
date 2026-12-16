import { selectedRecentSummary } from './catalogRowOwner';
import { deferSavedVisitSourceData } from './deferSavedVisitSourceData';
import { readRecentVisitDetailScope } from './recentVisitDetailScope';
import { dailyReportPresentation } from '../aiFeatures/integration/conversationDailyReportText';
import { readSavedHealthSummaryDetail } from './savedHealthSummaryDetail';
import { readConversationReportEvidence } from './conversationReportEvidence';
import { readSavedDailyReportArtifact } from '../storage/dailyReportArtifactValidation';
import { createSymptomSummaryPersistence } from '../aiFeatures/integration/symptomSummaryPersistence';
import { loadSavedVisitQuestionState } from '../aiFeatures/integration/savedVisitQuestions';
import { readSavedPossibilityDisplay } from './savedPossibilityDisplay';
import type { SqlDatabase } from '@orot/storage';
import { LocalEvidenceReferenceRegistry } from '../aiFeatures/integration/evidenceRegistry';
import { createSymptomSummaryStorage } from '../storage/symptomSummaryStorage';
import { createConversationArtifactStorage } from '../storage/conversationArtifactStorage';
import { projectGeneratedSummaryDetail } from './summaryDetail';
import type { SelectedPossibilityAdmission } from './selectedPossibilityAdmission';
import type { GeneratedReportRow, GeneratedReportDetail } from './types';
export async function readSelected(
  database: SqlDatabase,
  row: GeneratedReportRow,
  signal: AbortSignal,
  dependencies: {
    data: typeof import('../aiFeatures/integration/localData').openAiFeatureLocalData;
    records: typeof import('../storage/secureDatabase').openLocalStorage;
  },
  confirmHistorical?: () => Promise<boolean>,
  possibilityAdmission?: SelectedPossibilityAdmission,
  historicalPrepared?: boolean,
  selected?: () => boolean,
): Promise<GeneratedReportDetail | null> {
  const current = () => !signal.aborted && selected?.() !== false;
  if (!current()) return null;
  if (row.origin === 'conversation') {
    return readConversationReportEvidence(
      database,
      row,
      signal,
      possibilityAdmission,
      current,
    );
  }
  if (row.kind === 'health_pattern') return null;
  if (row.kind === 'health_summary')
    return row.origin === 'summary'
      ? readSavedHealthSummaryDetail(
          database,
          row,
          signal,
          dependencies.data,
          confirmHistorical,
          historicalPrepared,
          current,
        )
      : null;
  if (row.kind === 'daily_report') {
    // Superseded and invalidated runs share a tombstone. Never guess the reason or
    // substitute the current head for the selected historical run.
    // Shown as saved: no record or Calendar re-read, whatever the Calendar
    // access now (it governs only reading the Calendar again).
    const state: {
      result: Awaited<ReturnType<typeof readSavedDailyReportArtifact>>;
    } = { result: null };
    await database.transaction(async tx => {
      if (current())
        state.result = await readSavedDailyReportArtifact(tx, row.id);
    });
    if (!current() || !state.result) return null;
    return {
      paragraphs: [],
      dailyReport: dailyReportPresentation({
        status: 'saved',
        ...state.result,
      }),
      savedDailySources: {
        savedSources: state.result.context.sourceSnapshot?.records.map(
          ({ source, occurrence }) => ({ source, occurrence }),
        ),
        timeZone: state.result.context.identity.timeZone,
      },
    };
  }
  const registry = new LocalEvidenceReferenceRegistry();
  if (row.origin === 'visit') {
    const hasRecentProof = Boolean(selectedRecentSummary(row));
    const scoped = hasRecentProof
      ? await readRecentVisitDetailScope(database, signal, dependencies)
      : undefined;
    const ownsVisit = () =>
      current() && (!hasRecentProof || scoped?.current() === true);
    if (!ownsVisit()) return null;
    const records = scoped?.records ?? (await dependencies.records());
    if (!ownsVisit()) return null;
    const sourceAccess = scoped
      ? {
          sourceReader: scoped.data.repository,
          readHealthContext: scoped.data.readHealthContext,
          data: scoped.data,
          currentReadOnly: ownsVisit,
          sourceData: undefined,
        }
      : {
          sourceData: deferSavedVisitSourceData({
            database,
            records,
            current: ownsVisit,
            open: dependencies.data,
          }),
        };
    const ownsBody = () =>
      ownsVisit() && sourceAccess.sourceData?.current(signal) !== false;
    if (!ownsBody()) return null;
    const saved = await loadSavedVisitQuestionState({
      appointmentId: row.id,
      records,
      registry,
      ...sourceAccess,
    });
    if (!ownsBody() || saved.status !== 'ready' || saved.questions.length === 0)
      return null;
    return {
      paragraphs: [],
      // Keep the stored order and wording, without transferring source or edit authority.
      visitQuestions: saved.questions.map(question => ({
        id: question.identity.id,
        questionText: question.questionText,
        rationale: question.rationale,
        priority: question.priority,
      })),
      warning: saved.restorationNotice,
      savedReportCreatedAt: saved.savedQuestionGroupCreatedAt,
    };
  }
  // Shown as saved: one read, no source restore or review.
  const saved = await readSavedPossibilityDisplay(database, row.id, current);
  if (!saved || 'status' in saved) return null;
  const original = saved.analysis.savedSummary;
  // A same-looking Conversation answer or a preview never supplies a pin
  // capability. Saving the bookmark runs the full check.
  const bookmarkOriginal =
    row.origin === 'summary' &&
    row.kind === 'possibilities' &&
    row.key === `summary:${row.id}` &&
    !row.unavailable &&
    saved.analysis.presentation === undefined &&
    original?.status === 'saved' &&
    original.id === row.id
      ? (selectionCurrent: () => boolean) =>
          createConversationArtifactStorage(
            database,
          ).bookmarkDiseasePossibilities({
            id: row.id,
            revision: saved.revision,
            current: () => !signal.aborted && selectionCurrent(),
          })
      : undefined;
  return {
    ...projectGeneratedSummaryDetail(saved.analysis),
    ...(bookmarkOriginal ? { bookmarkOriginal } : {}),
  };
}
export function openSummaryReader(
  database: SqlDatabase,
  registry: LocalEvidenceReferenceRegistry,
  data: typeof import('../aiFeatures/integration/localData').openAiFeatureLocalData,
) {
  return createSymptomSummaryPersistence({
    registry,
    data,
    storage: async () => createSymptomSummaryStorage(database),
  });
}
