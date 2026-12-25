import { notifyConversationVisibilityChanged } from './conversationVisibilityEvents';
import { createConversationDisplayPredecessorReader } from './conversationDisplayPredecessor';
import { createStoredConversationWatch } from './watchStoredConversations';
import { createSavedConversationPossibilityReference } from './savedConversationPossibilityReference';
import { createConversationPossibilityOriginalReader } from './readConversationPossibilityOriginal';
import { createArchivedPairedDetailsOwner } from './archivedPairedDetailsOwner';
import { createConversationAnswerMemory } from './conversationAnswerMemoryStore';
import { createHeardCallAnswers } from './heardCallAnswerStore';
import { createConversationArtifactAppend } from './conversationArtifactAppend';
import { readConversationGeneration as generation } from './conversationGeneration';
import { createConversationWarmLeaseReader } from './conversationWarmLease';
import { createSavedGeneratedReportReferences } from './savedGeneratedReportReferences';
import { registerConversationStrictReaders } from './conversationStrictReadOwner';
import { createPlainConversationContextReader } from './plainConversationContext';
import { createConversationStoredPhotoLinks } from './conversationStoredPhotoLinks';
import { createDirectPhotoReplyWriter } from './conversationDirectPhotoReplies';
import { conversationTimelinePages } from './conversationTimelinePages';
import { createConversationDisplayReads } from './conversationDisplayReads';
import { carriedSessionSummaryReader } from './carriedSessionSummary';
import { continuousConversationStorage } from './continuousConversationStorage';
import { conversationSteeringHistory } from './conversationSteeringHistory';
import { conversationWorkflowContinuationOpener } from './conversationWorkflowContinuationOpener';
import { captureIndependentReadRevision } from './protectedReadRevision';
import type { SqlDatabase } from '@orot/storage';
import { ensureConversationArtifactSchema } from './conversationArtifactSchemaAdmission';
import { createConversationArtifactReader } from './conversationArtifactRead';
import { createConversationCompletionReader } from './conversationCompletionReader';
import { createConversationProjectionReaders } from './conversationHistoryPresentation';
import { listConversationArtifactPage } from './conversationArtifactPages';
import { createConversationSessionVisibility } from './conversationSessionVisibility';
import { createConversationToolEventStorage } from './conversationToolEventStorage';
import { createFilteredToolPeriodStorage } from './conversationToolFilteredStorage';
import { createConversationPreviewStorage } from './conversationPreviewStorage';
import { turnsBeforeSessionReader } from './conversationSessionStarts';
import { createConversationPromptCheckpoints } from './conversationPromptSession';
import { createConversationRequestStorage } from './conversationRequestStorage';
import { createConversationTaskCardStorage } from './conversationTaskCards';
import { withPossibilityDocuments } from './possibilityDocumentContext';
import type { ConversationArtifact } from './conversationArtifactCodec';
import { readCommittedScreen } from './committedScreenRead';
import { closeMemoriesOfConversation } from './savedMemorySourceState';
/** Session and source validation share each write transaction; no retry can reopen a removed session. */
export function createConversationArtifactStorage(
  database: SqlDatabase,
  isCurrentDatabase?: (owner: SqlDatabase) => boolean,
) {
  let ready: Promise<void> | undefined;
  const ensure = async () => {
    if (isCurrentDatabase?.(database) === false)
      throw new Error('Conversation archive database owner retired.');
    ready ??= ensureConversationArtifactSchema(database).catch(error => {
      ready = undefined;
      throw error;
    });
    await ready;
    if (isCurrentDatabase?.(database) === false)
      throw new Error('Conversation archive database owner retired.');
  };
  const ownsDatabase = () => isCurrentDatabase?.(database) !== false;
  const readConversationDisplayPredecessor =
    createConversationDisplayPredecessorReader(
      database,
      ensure,
      isCurrentDatabase,
    );
  const tools = createConversationToolEventStorage(database, ensure);
  const append = createConversationArtifactAppend(database, ensure);
  const generatedReferences = createSavedGeneratedReportReferences(
    database,
    ensure,
    isCurrentDatabase,
  );
  const possibilities = createSavedConversationPossibilityReference(
    database,
    ensure,
    isCurrentDatabase,
  );
  const storedAnswers = createConversationAnswerMemory(database, ensure);
  const projections = createConversationProjectionReaders(database, ensure);
  const storage = {
    ...generatedReferences,
    ...storedAnswers,
    ...createHeardCallAnswers(database, ensure, ownsDatabase, storedAnswers),
    ...possibilities,
    async listSavedGeneratedReportReferences() {
      const [existing, conversation] = await Promise.all([
        generatedReferences.listSavedGeneratedReportReferences(),
        possibilities.listBookmarkedConversationPossibilities(),
      ]);
      return [...existing, ...conversation].sort(
        (a, b) =>
          b.savedAt.localeCompare(a.savedAt) ||
          a.artifactId.localeCompare(b.artifactId),
      );
    },
    readPossibilityOriginal: createConversationPossibilityOriginalReader(
      database,
      isCurrentDatabase,
    ),
    readSavedPossibilityDetail: createConversationPossibilityOriginalReader(
      database,
      isCurrentDatabase,
      undefined,
      true,
    ),
    captureRichTextDisplayRevision() {
      if (!isCurrentDatabase?.(database)) return;
      const revision = captureIndependentReadRevision(database);
      if (!revision) return;
      const current = () => isCurrentDatabase(database) && revision.current();
      return {
        current,
        watch: (lost: () => void) =>
          current() ? revision.watch(lost) : undefined,
      };
    },
    readMountedPairedDetails: createArchivedPairedDetailsOwner(
      database,
      isCurrentDatabase,
    ),
    writeDirectPhotoReply: createDirectPhotoReplyWriter(database, ensure),
    ...createConversationStoredPhotoLinks(database, ensure),
    ...projections,
    // Opening a session reads its rows on the screen reader (#4065); without
    // one, the writer's own reader answers exactly as before.
    readSessionPresentationMany: (
      ...args: Parameters<typeof projections.readSessionPresentationMany>
    ) =>
      readCommittedScreen(database, reader =>
        (reader === database
          ? projections
          : createConversationProjectionReaders(reader, ensure)
        ).readSessionPresentationMany(...args),
      ),
    readPlainContextPage: createPlainConversationContextReader(
      database,
      conversationTimelinePages(database, ensure),
    ),
    continuousSession: continuousConversationStorage(database, ensure),
    readSessionSummary: carriedSessionSummaryReader(database, ensure),
    turnsBeforeSession: turnsBeforeSessionReader(database, ensure),
    readConversationDisplayPredecessor,
    watchStoredConversations: createStoredConversationWatch(
      database,
      isCurrentDatabase,
    ),
    validateWarmLease: createConversationWarmLeaseReader(database, ensure),
    readSteeringHistory: conversationSteeringHistory(database, ensure),
    openWorkflowContinuation: conversationWorkflowContinuationOpener(database),
    ...createConversationPreviewStorage(database, ensure, ownsDatabase),
    ...createConversationPromptCheckpoints(database, ensure, ownsDatabase),
    ...createConversationRequestStorage(database, ensure),
    ...createConversationTaskCardStorage(database, ensure),
    ...createConversationDisplayReads(database, ensure),
    ...tools,
    ...createFilteredToolPeriodStorage(database, ensure),
    ...createConversationSessionVisibility(database, ensure),
    ...createConversationArtifactReader(
      database,
      ensure,
      tools.readToolTurnsSnapshot,
    ),
    readCommittedCompletion: createConversationCompletionReader(
      database,
      ensure,
      ownsDatabase,
    ),
    async currentGeneration() {
      await ensure();
      return generation(database);
    },
    async createSession(id: string, expectedGeneration: number) {
      if (!id || id.length > 200) throw new Error('Invalid session identity.');
      await ensure();
      await database.transaction(async tx => {
        if ((await generation(tx)) !== expectedGeneration)
          throw new Error('Conversation data was cleared.');
        const removed = await tx.execute(
          'SELECT id FROM conversation_artifact_removed_sessions WHERE id = ?',
          [id],
        );
        if (removed.rows.length)
          throw new Error('Conversation session was removed.');
        // A retry after an uncertain commit may reuse only the original active lease.
        const existing = await tx.execute(
          'SELECT generation, hidden, version FROM conversation_artifact_sessions WHERE id = ?',
          [id],
        );
        if (existing.rows.length) {
          const row = existing.rows[0]!;
          if (
            row.generation !== expectedGeneration ||
            row.hidden !== 0 ||
            row.version !== 0
          )
            throw new Error('Conversation session was removed.');
          return;
        }
        await tx.execute(
          'INSERT INTO conversation_artifact_sessions (id, generation) VALUES (?, ?)',
          [id, expectedGeneration],
        );
      });
      return 0;
    },
    async deleteSession(id: string) {
      await ensure();
      await database.transaction(async tx => {
        // A pending create must not resurrect a session deleted before its row existed.
        await tx.execute(
          'INSERT OR IGNORE INTO conversation_artifact_removed_sessions (id) VALUES (?)',
          [id],
        );
        await tx.execute(
          'DELETE FROM conversation_artifact_sessions WHERE id = ?',
          [id],
        );
        await closeMemoriesOfConversation(tx);
      });
      notifyConversationVisibilityChanged(id);
    },
    append,
    /** Adds the save-time document context to a new answer before append. */
    withPossibilityDocuments: (value: ConversationArtifact) =>
      withPossibilityDocuments(database, value),
    async list(
      sessionId: string,
      cursor?: { readonly createdAt: string; readonly id: string },
      limit = 50,
      kind: 'conversation' | 'treatment' = 'conversation',
      ids?: readonly string[],
    ) {
      await ensure();
      return readCommittedScreen(
        database,
        reader =>
          listConversationArtifactPage(
            reader,
            sessionId,
            cursor,
            limit,
            kind,
            ids,
          ),
        'one',
      );
    },
  };
  registerConversationStrictReaders(storage);
  return storage;
}
