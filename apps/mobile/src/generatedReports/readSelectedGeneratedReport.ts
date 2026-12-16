import { parseConversationLocator } from '../agent/visitQuestions/conversationEvidence';
import { parseHealthContextScope } from '../healthEvidence/healthContext/scope';
import { savedSpanId } from '../agent/visitQuestions/savedSpanReference';
import { selectedRecentSummary } from './catalogRowOwner';
import { deferSavedVisitSourceData } from './deferSavedVisitSourceData';
import { readRecentVisitDetailScope } from './recentVisitDetailScope';
import { dailyReportPresentation } from '../aiFeatures/integration/conversationDailyReportText';
import { readSavedHealthSummaryDetail } from './savedHealthSummaryDetail';
import { readConversationReportEvidence } from './conversationReportEvidence';
import { readHistoricalDailyBody } from '../storage/dailyReportHistoricalBody';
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
    // Only the new supersession receipt admits a non-active exact body.
    // Shown as saved: no record or Calendar re-read, whatever the Calendar
    // access now (it governs only reading the Calendar again).
    const state: {
      result: Awaited<ReturnType<typeof readSavedDailyReportArtifact>>;
    } = { result: null };
    const retained: {
      result: Awaited<ReturnType<typeof readHistoricalDailyBody>>;
    } = { result: null };
    await database.transaction(async tx => {
      if (!current()) return;
      const active = await readSavedDailyReportArtifact(tx, row.id);
      if (!current()) return;
      if (active) {
        state.result = active;
        return;
      }
      const historical = await readHistoricalDailyBody(tx, row, current);
      if (historical && current()) retained.result = historical;
    });
    const result = state.result ?? retained.result;
    if (!current() || !result) return null;
    return {
      paragraphs: [],
      dailyReport: dailyReportPresentation({
        status: 'saved',
        ...result,
      }),
      savedDailySources: {
        savedSources: result.context.sourceSnapshot?.records.map(
          ({ source, occurrence }) => ({ source, occurrence }),
        ),
        timeZone: result.context.identity.timeZone,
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
      // Keep the stored order and wording, without transferring edit authority.
      visitQuestions: saved.questions.map(question => {
        const sourceLinks = sourceAccess.sourceData
          ? question.citations.flatMap(citation => {
              const original = saved.resolveCitation?.(citation);
              const spanId = savedSpanId(original);
              const source =
                original && parseConversationLocator(original.locator);
              const identity = spanId
                ? { spanId }
                : source
                  ? {
                      savedConversation: {
                        kind: source.kind,
                        id: source.id,
                        revision: source.revision,
                      },
                    }
                  : original && parseHealthContextScope(original.locator)
                    ? {
                        savedPeriod: {
                          id: original.sourceId,
                          revision: original.sourceRevision,
                        },
                      }
                    : undefined;
              return identity
                ? [
                    {
                      turnId: row.id,
                      createdAt: row.createdAt,
                      visitQuestion: {
                        id: question.identity.id,
                        revision: question.identity.expectedRevision,
                        ...identity,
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
