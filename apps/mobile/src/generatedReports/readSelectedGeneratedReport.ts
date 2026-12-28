import { storedQuestionNotes } from '../nextVisitQuestions/storedQuestionNotes';
import {
  catalogRowOwner,
  isRenewedRecordsRead,
  selectedRecentSummary,
} from './catalogRowOwner';
import { readRecentVisitDetailScope } from './recentVisitDetailScope';
import { captureSettledVisitRecordsPeriods } from './readSavedVisitRecordsPeriod';
import {
  isCurrentVisitRecords,
  savedVisitRecordsTarget,
  savedVisitCatalogVersions,
} from './savedVisitRecordsSource';
import { readSavedDailyDetail } from './readSavedDailyDetail';
import { readSavedHealthSummaryDetail } from './savedHealthSummaryDetail';
import { readConversationReportEvidence } from './conversationReportEvidence';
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
  ownsRecords?: () => boolean,
  historicalDaily?: boolean,
): Promise<GeneratedReportDetail | null> {
  const current = () => !signal.aborted && selected?.() !== false;
  if (!current() || row.kind === 'unavailable_summary') return null;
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
  if (row.kind === 'daily_report')
    return readSavedDailyDetail(
      database,
      row,
      current,
      historicalDaily,
      ownsRecords,
    );
  const registry = new LocalEvidenceReferenceRegistry();
  if (row.origin === 'visit') {
    const selectedProof = selectedRecentSummary(row);
    const hasRecentProof = Boolean(selectedProof);
    const scoped = hasRecentProof
      ? await readRecentVisitDetailScope(database, signal, dependencies)
      : undefined;
    const ownsVisit = () =>
      current() && (!hasRecentProof || scoped?.current() === true);
    if (!ownsVisit()) return null;
    // Recent has its own scoped proof and keeps the same reader. The full
    // Records detail can restore the body without opening feature source data.
    const data = scoped?.data;
    const records = scoped?.records ?? (await dependencies.records());
    if (!ownsVisit()) return null;
    const ownsPeriod = () =>
      ownsVisit() &&
      selectedRecentSummary(row) === selectedProof &&
      (!selectedProof || isRenewedRecordsRead(selectedProof, database)) &&
      ownsRecords?.() === true &&
      catalogRowOwner(row)?.() === true &&
      isCurrentVisitRecords(database, records);
    const periodVersions = ownsPeriod()
      ? savedVisitCatalogVersions(row.removalVersion)
      : undefined;
    // Do not let the body reader's legacy settlement issue a period link.
    const settledPeriods = periodVersions?.size
      ? await captureSettledVisitRecordsPeriods({
          database,
          records,
          turnId: row.id,
          versions: periodVersions,
          current: ownsPeriod,
          signal,
        })
      : undefined;
    if (!ownsVisit()) return null;
    const saved = await loadSavedVisitQuestionState({
      appointmentId: row.id,
      records,
      sourceReader: data?.repository,
      registry,
      readHealthContext: data?.readHealthContext,
      data,
      currentReadOnly: hasRecentProof ? ownsVisit : undefined,
    });
    if (
      !ownsVisit() ||
      saved.status !== 'ready' ||
      saved.questions.length === 0
    )
      return null;
    const versions =
      !hasRecentProof &&
      ownsRecords?.() === true &&
      isCurrentVisitRecords(database, records)
        ? savedVisitCatalogVersions(row.removalVersion)
        : undefined;
    const canOfferPeriod = ownsPeriod();
    return {
      paragraphs: [],
      // Only the owned full Records reader offers local typed source links;
      // neither Recent nor a reader without canonical ownership gets them.
      visitQuestions: saved.questions.map(question => {
        const { id, expectedRevision } = question.identity;
        const existingVersion = versions?.get(id);
        const periodVersion =
          canOfferPeriod && settledPeriods?.get(id) === expectedRevision
            ? periodVersions?.get(id)
            : undefined;
        const sourceLinks =
          existingVersion || periodVersion
            ? question.citations.flatMap(citation => {
                const original = savedVisitRecordsTarget(
                  saved.resolveCitation?.(citation),
                  Boolean(periodVersion),
                );
                if (!original) return [];
                const version =
                  'savedPeriod' in original ? periodVersion : existingVersion;
                return version
                  ? [
                      {
                        turnId: row.id,
                        createdAt: row.createdAt,
                        visitQuestion: {
                          id: question.identity.id,
                          revision: question.identity.expectedRevision,
                          version,
                          ...original,
                        },
                      },
                    ]
                  : [];
              })
            : [];
        return {
          id: question.identity.id,
          questionText: question.questionText,
          rationale: question.rationale,
          priority: question.priority,
          ...(sourceLinks.length > 0 && { sourceLinks }),
        };
      }),
      visitQuestionNotes: storedQuestionNotes(saved),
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
