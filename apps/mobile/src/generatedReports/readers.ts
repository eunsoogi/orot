import { readSelected, openSummaryReader } from './readSelectedGeneratedReport';
import { holdOverviewSavedReportContinuity } from './overviewSavedReportContinuity';
import { createStandaloneSummarySources } from './standaloneSummarySources';
import { fingerprint } from '../aiFeatures/integration/evidenceUtils';
import { savedHistoricalReadAdmission } from './savedReportNativeProtection';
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
    list: before => listGeneratedReports(database, before, Boolean(owns)),
    async read(
      row,
      signal,
      onHistoricalProtectionLost,
      parkSettledBody,
      retainedDisplay,
    ) {
      if (signal.aborted) return null;
      const admission =
        !retainedDisplay && onHistoricalProtectionLost
          ? savedHistoricalReadAdmission(
              signal,
              onHistoricalProtectionLost,
              parkSettledBody,
            )
          : undefined;
      const prepareHistorical =
        retainedDisplay &&
        row.origin === 'summary' &&
        row.kind === 'health_summary';
      if (prepareHistorical)
        await createSymptomSummaryStorage(database).prepareRetentionGuards();
      if (signal.aborted) return null;
      const dataOwner =
        retainedDisplay && owns && onHistoricalProtectionLost
          ? holdOverviewSavedReportContinuity({
              database,
              signal,
              owns: () => owns(database),
              retire: onHistoricalProtectionLost,
            })
          : undefined;
      if (retainedDisplay && owns && !dataOwner) return null;
      let displayed = false;
      try {
        const result = await readSelected(
          database,
          row,
          signal,
          dependencies,
          dataOwner?.confirm ?? admission?.confirm,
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
          admission?.dispose();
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
