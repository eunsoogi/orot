import { rememberReportDatabase } from './retainedReportTap';
import {
  recentConversationTapRevision,
  stampRecentConversationRows,
  verifyRecentConversationTapRevision,
} from './recentConversationTapRevision';
import { matchesCatalogRevision } from './otherCatalogExclusions';
import { readSelected } from './readSelectedGeneratedReport';
import {
  bindCatalogRowOwner,
  bindSelectedRecentSummary,
  selectedRecentSummary,
} from './catalogRowOwner';
import { createStandaloneSummarySources } from './standaloneSummarySources';
import { readSavedPossibilityDisplay } from './savedPossibilityDisplay';
import { projectGeneratedSummaryDetail } from './summaryDetail';
import type { SelectedPossibilityAdmission } from './selectedPossibilityAdmission';
import { createArchivedCitationService } from '../aiFeatures/integration/archivedCitationService';
import type { SqlDatabase } from '@orot/storage';
import { createConversationArtifactStorage } from '../storage/conversationArtifactStorage';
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
  const reader: BookmarkedGeneratedReportReader = {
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
      // Shown as saved: one read, no source restore, review or re-read.
      const saved = await readSavedPossibilityDisplay(database, id);
      return saved &&
        !('status' in saved) &&
        saved.revision === revision &&
        current()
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
      if (!owns) return listGeneratedReports(database, before);
      let rows: Awaited<ReturnType<typeof listGeneratedReports>> = [];
      await database.transaction(async tx => {
        rows = await listGeneratedReports(tx, before, true);
        await stampRecentConversationRows(tx, rows, () => owns(database));
      });
      for (const row of rows) {
        rememberReportDatabase(row, database);
        bindCatalogRowOwner(row, () => owns(database));
        // Older catalogs omit the removal version. Carry the listing snapshot
        // through the route copy without granting deletion or adopting a new answer.
        if (row.origin === 'conversation' && !row.removalVersion) {
          const revision = recentConversationTapRevision(row);
          bindSelectedRecentSummary(row, {
            database,
            verify: async current =>
              revision !== undefined &&
              (await verifyRecentConversationTapRevision(
                database,
                row,
                revision,
                () => current() && owns(database),
              )),
          });
        }
      }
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
      const recent = selectedRecentSummary(row);
      const current = () => !signal.aborted && Boolean(owns?.(database));
      // A retained list can outlive a same-ID rewrite. Compare the selected
      // revision on both sides of the body read, never adopt a newer result.
      const verify = recent
        ? () => recent.database === database && recent.verify(current)
        : retainedDisplay && owns && row.removalVersion && !row.unavailable
          ? async () =>
              current() &&
              (await matchesCatalogRevision(database, row)) &&
              current()
          : undefined;
      if (verify && !(await verify())) return null;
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
          !signal.aborted &&
          result !== null &&
          dataOwner?.current() !== false &&
          (!verify || (await verify()));
        return displayed ? result : null;
      } finally {
        if (!displayed) {
          dataOwner?.dispose();
        }
      }
    },
  };
  if (owns) rememberReportDatabase(reader, database);
  return reader;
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
