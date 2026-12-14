import { readSavedBookmarkRemovalCatalog } from './savedBookmarkRemoval';
export async function openSavedGeneratedReportReferences(
  selected = () => true,
) {
  const [
    { openLocalAgentMemoryDatabase, isCurrentLocalAgentMemoryDatabase },
    { createConversationArtifactStorage },
  ] = await Promise.all([
    import('../storage/secureDatabase'),
    import('../storage/conversationArtifactStorage'),
  ]);
  if (!selected()) throw new Error('Saved material selection retired.');
  const database = await openLocalAgentMemoryDatabase();
  const storage = createConversationArtifactStorage(
    database,
    isCurrentLocalAgentMemoryDatabase,
  );
  // Cold previews cannot be carried to a replacement encrypted database,
  // even if it reports an identical session/turn ID after a restore.
  const owned = (current: () => boolean) => () =>
    isCurrentLocalAgentMemoryDatabase(database) && current();
  const ownership: { readonly isCurrentDatabase?: () => boolean } = {
    isCurrentDatabase: () => isCurrentLocalAgentMemoryDatabase(database),
  };
  return {
    ...storage,
    ...ownership,
    listSavedBookmarkRemovalCatalog: (current = () => true) =>
      readSavedBookmarkRemovalCatalog(
        database,
        () => isCurrentLocalAgentMemoryDatabase(database),
        storage.listSavedGeneratedReportReferences,
        storage.listSavedConversationAnswers,
        current,
      ),
    bookmarkDailyReport: (
      input: Parameters<typeof storage.bookmarkDailyReport>[0],
    ) =>
      storage.bookmarkDailyReport({
        ...input,
        current: input.confirmArchivedProtection
          ? owned(input.current)
          : input.current,
      }),
    bookmarkHealthSummary: (
      input: Parameters<typeof storage.bookmarkHealthSummary>[0],
    ) =>
      storage.bookmarkHealthSummary({
        ...input,
        current: input.archive ? owned(input.current) : input.current,
      }),
    readArchivedVisitBookmarkPreview: (
      input: Parameters<typeof storage.readArchivedVisitBookmarkPreview>[0],
    ) =>
      storage.readArchivedVisitBookmarkPreview({
        ...input,
        current: owned(input.current),
      }),
    bookmarkArchivedVisitQuestions: (
      input: Parameters<typeof storage.bookmarkArchivedVisitQuestions>[0],
    ) =>
      storage.bookmarkArchivedVisitQuestions({
        ...input,
        current: owned(input.current),
      }),
    bookmarkAutomaticVisitQuestions: (
      input: Parameters<typeof storage.bookmarkAutomaticVisitQuestions>[0],
    ) =>
      storage.bookmarkAutomaticVisitQuestions({
        ...input,
        current: owned(input.current),
      }),
  };
}
