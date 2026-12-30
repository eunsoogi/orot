import { openSavedGeneratedReportReferences } from './openSavedGeneratedReportReferences';
import { savedBookmarkId } from './savedBookmarkIds';

/** Takes back one kept answer or report by its list identity, with the same
 * exact removal that the Memory screen uses. The original stays. */
export async function removeKeptMemory(memoryId: string): Promise<boolean> {
  const storage = await openSavedGeneratedReportReferences();
  const { generated, answers } =
    await storage.listSavedBookmarkRemovalCatalog();
  const kept =
    answers.find(
      row => savedBookmarkId('answer', row.artifactId) === memoryId,
    ) ??
    generated.find(
      ({ artifactId, reportKind }) =>
        savedBookmarkId(
          !reportKind || reportKind === 'health_summary'
            ? 'report'
            : reportKind,
          artifactId,
        ) === memoryId,
    );
  return (
    (await kept?.unlinkBookmark?.({
      current: storage.isCurrentDatabase ?? (() => true),
      confirm: async () => true,
    })) === true
  );
}
