import type { createConversationArtifactStorage } from '../conversationArtifactStorage';

type BookmarkReaders = Pick<
  ReturnType<typeof createConversationArtifactStorage>,
  'listSavedGeneratedReportReferences' | 'listSavedConversationAnswers'
>;

/** Legacy test mounts can read actual SQLite references but did not admit a removal owner. */
export function withUnownedBookmarkCatalogFixture<T extends BookmarkReaders>(
  storage: T,
) {
  return {
    ...storage,
    isCurrentDatabase: () => false,
    async listSavedBookmarkRemovalCatalog() {
      const [generated, answers] = await Promise.all([
        storage.listSavedGeneratedReportReferences(),
        storage.listSavedConversationAnswers(),
      ]);
      return {
        generated: generated.map(row => ({
          ...row,
          unlinkBookmark: undefined,
        })),
        answers: answers.map(row => ({ ...row, unlinkBookmark: undefined })),
      };
    },
  };
}
