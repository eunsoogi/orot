import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import {
  countStatements,
  minute,
  signal,
} from '../../../storage/testSupport/joinedConversationFixture';
import { conversationJoinedHistoryOption } from '../conversationJoinedHistoryOption';
import { answer } from '../testSupport/joinedUnreadableFixture';

/** Statements for one whole page, bodies included, when each of its ten
 * answers belongs to another conversation, the widest spread a page can have. */
const PAGE_WITH_BODIES_STATEMENT_LIMIT = 60;
test.each([100, 1_000])(
  'opening reads one page of bodies, and its statements do not grow with %d conversations',
  conversations =>
    withMigratedDatabase(async ({ database }) => {
      const generation =
        await createConversationArtifactStorage(database).currentGeneration();
      await database.transaction(async tx => {
        for (let i = 0; i < conversations; i++) {
          const sessionId = `c-${i}`;
          await tx.execute(
            'INSERT INTO conversation_artifact_sessions (id, generation) VALUES (?, ?)',
            [sessionId, generation],
          );
          await tx.execute(
            'INSERT INTO conversation_artifacts (id, session_id, created_at, result_json) VALUES (?, ?, ?, ?)',
            [
              `row-${i}`,
              sessionId,
              minute(i),
              answer(`row-${i}`, minute(i), { sessionId }),
            ],
          );
        }
      });
      const observed = countStatements(database);
      const storage = createConversationArtifactStorage(observed.database);
      await storage.currentGeneration();
      const bodies = jest.fn(storage.readSessionPresentationMany);
      const read = conversationJoinedHistoryOption(async () => ({
        ...storage,
        readSessionPresentationMany: bodies,
      }));
      observed.counter.statements = 0;
      const first = await read(signal);
      expect(first.entries).toHaveLength(10);
      expect(bodies.mock.calls.flatMap(([, , ids]) => ids)).toHaveLength(10);
      expect(observed.counter.statements).toBeLessThanOrEqual(
        PAGE_WITH_BODIES_STATEMENT_LIMIT,
      );
      // Older bodies are read only when the next page is asked for.
      await read(signal, first.nextCursor!);
      expect(bodies.mock.calls.flatMap(([, , ids]) => ids)).toHaveLength(20);
    }),
);
