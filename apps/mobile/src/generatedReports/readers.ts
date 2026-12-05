import { readSelected, openSummaryReader } from './readSelectedGeneratedReport';
import { bindCatalogRowOwner } from './catalogRowOwner';
import { createStandaloneSummarySources } from './standaloneSummarySources';
import { fingerprint } from '../aiFeatures/integration/evidenceUtils';
import { projectGeneratedSummaryDetail } from './summaryDetail';
import type { SelectedPossibilityAdmission } from './selectedPossibilityAdmission';
import { createArchivedCitationService } from '../aiFeatures/integration/archivedCitationService';
import type { SqlDatabase } from '@orot/storage';
import { createConversationArtifactStorage } from '../storage/conversationArtifactStorage';
import { LocalEvidenceReferenceRegistry } from '../aiFeatures/integration/evidenceRegistry';
const openAiFeatureLocalData = async () =>
  (
    await import('../aiFeatures/integration/localData')
  ).openAiFeatureLocalData();
const openLocalStorage = async () =>
  (await import('../storage/secureDatabase')).openLocalStorage();
import { createSymptomSummaryStorage } from '../storage/symptomSummaryStorage';
import { listGeneratedReports } from './catalog';
import { protectedConversationCatalogRemoval } from './protectedConversationCatalogRemoval';
import type { BookmarkedGeneratedReportReader } from './types';
export function createGeneratedReportReader(
  database: SqlDatabase,
  dependencies = { data: openAiFeatureLocalData, records: openLocalStorage },
  owns?: SelectedPossibilityAdmission['isCurrentDatabase'],
): BookmarkedGeneratedReportReader {
  const bookmarks = createConversationArtifactStorage(database);
  return {
    standaloneSummarySources: createStandaloneSummarySources(database, owns),
    archivedSources: createArchivedCitationService(async () => ({
      ...(await dependencies.data()),
      isCurrentDatabase: owns ? () => owns(database) : undefined,
      openConversationArtifactStorage: async () => bookmarks,
    })),
    async readBookmarkedDiseasePossibilities(id, current) {
      const revision = await bookmarks.readSavedDiseasePossibilitiesPin(
        id,
        current,
      );
      if (!revision || !current()) return null;
      const saved = await openSummaryReader(
        database,
        new LocalEvidenceReferenceRegistry(),
        dependencies.data,
      ).readCommittedStatus(id);
      if (
        !saved ||
        'status' in saved ||
        saved.revision !== revision ||
        saved.analysis.presentation !== undefined ||
        saved.analysis.savedSummary?.status !== 'saved' ||
        saved.analysis.savedSummary.id !== id ||
        saved.analysis.savedSummary.sourceChanged ||
        !current()
      )
        return null;
      // Keep the original review warnings, then revalidate the exact retained
      // snapshot after those source reads; never publish their stale result.
      const verified = await bookmarks.readSavedDiseasePossibilitiesReference(
        id,
        current,
      );
      return current() && verified && fingerprint(verified) === revision
        ? projectGeneratedSummaryDetail(saved.analysis)
        : null;
    },
    ...(owns && {
      catalogOwnerCurrent: () => owns(database),
      prepareCatalogRemoval: protectedConversationCatalogRemoval(
        database,
        owns,
      ),
    }),
    async list(before) {
      const rows = await listGeneratedReports(database, before, Boolean(owns));
      if (owns)
        for (const row of rows) bindCatalogRowOwner(row, () => owns(database));
      return rows;
    },
    async read(
      row,
      signal,
      onHistoricalProtectionLost,
      parkSettledBody,
      retainedDisplay,
    ) {
      if (signal.aborted) return null;
      // A historical body reads once; no app-side protection witness is asked.
      const prepareHistorical =
        retainedDisplay &&
        row.origin === 'summary' &&
        row.kind === 'health_summary';
      if (prepareHistorical)
        await createSymptomSummaryStorage(database).prepareRetentionGuards();
      if (signal.aborted) return null;
      // A retained detail is owned by its exact database owner and request
      // only. No display-time writer epoch is held, so an unrelated write
      // (such as a Conversation tool event) cannot retire a displayed body.
      // Committed deletions reach the destination through change events.
      const dataOwner =
        retainedDisplay && owns
          ? {
              current: () => !signal.aborted && owns(database),
              confirm: async () => !signal.aborted && owns(database),
              dispose: () => {},
            }
          : undefined;
      if (dataOwner && !dataOwner.current()) return null;
      let displayed = false;
      try {
        const result = await readSelected(
          database,
          row,
          signal,
          dependencies,
          dataOwner?.confirm,
          owns && onHistoricalProtectionLost
            ? {
                isCurrentDatabase: owns,
                retireSelection: onHistoricalProtectionLost,
                parkSettledBody,
                ...(retainedDisplay && { overviewContinuity: { owns } }),
              }
            : undefined,
          prepareHistorical,
        );
        displayed =
          !signal.aborted && result !== null && dataOwner?.current() !== false;
        return displayed ? result : null;
      } finally {
        if (!displayed) {
          dataOwner?.dispose();
        }
      }
    },
  };
}
/** Storage opens lazily when the Records browser is used, not during application import. */
export async function openGeneratedReportReader() {
  const { openLocalAgentMemoryDatabase, isCurrentLocalAgentMemoryDatabase } =
    await import('../storage/secureDatabase');
  return createGeneratedReportReader(
    await openLocalAgentMemoryDatabase(),
    undefined,
    isCurrentLocalAgentMemoryDatabase,
  );
}
