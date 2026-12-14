import { readSelected } from './readSelectedGeneratedReport';
import {
  bindCatalogRowOwner,
  catalogRowOwner,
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
  const checkCatalog = (current?: () => boolean) => {
    if (current?.() === false || (owns && !owns(database)))
      throw new Error('Report catalog owner retired.');
  };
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
      // Shown as saved: one read, no source restore, review or re-read.
      const saved = await readSavedPossibilityDisplay(database, id, current);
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
    async list(before, selected) {
      const current = () => selected?.() !== false && (!owns || owns(database));
      checkCatalog(current);
      const rows = await listGeneratedReports(
        database,
        before,
        Boolean(owns),
        current,
      );
      checkCatalog(current);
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
      // Direct selections can outlive both the listing and the original reader.
      const listedBy = catalogRowOwner(row);
      const admitted = () =>
        !signal.aborted &&
        (!owns || owns(database)) &&
        (!listedBy || listedBy());
      if (!admitted()) return null;
      const recent = selectedRecentSummary(row);
      const current = () => !signal.aborted && Boolean(owns?.(database));
      if (
        recent &&
        (recent.database !== database || !(await recent.verify(current)))
      )
        return null;
      // A historical body reads once; no app-side protection witness is asked.
      const prepareHistorical =
        retainedDisplay &&
        row.origin === 'summary' &&
        row.kind === 'health_summary';
      if (prepareHistorical)
        await createSymptomSummaryStorage(database).prepareRetentionGuards();
      if (!admitted()) return null;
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
          admitted,
        );
        displayed =
          result !== null &&
          (!recent || (await recent.verify(current))) &&
          admitted();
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
export async function openGeneratedReportReader(current = () => true) {
  const { openLocalAgentMemoryDatabase, isCurrentLocalAgentMemoryDatabase } =
    await import('../storage/secureDatabase');
  if (!current()) throw new Error('Report selection owner retired.');
  return createGeneratedReportReader(
    await openLocalAgentMemoryDatabase(),
    undefined,
    isCurrentLocalAgentMemoryDatabase,
  );
}
