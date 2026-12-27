import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import { saveTurn } from '../../aiFeatures/integration/testSupport/listedHistoryFixture';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import { settleConversationSessionList } from '../conversationSessionList';
import { listConversationSessionPage } from '../conversationSessionPages';
import { readConversationSessionTitles } from '../conversationSessionTitles';
import { countRowEvaluations } from '../testSupport/rowEvaluationCounter';

const pageSize = 5;

/** Rows that each first page evaluates, for one amount of saved history. */
async function firstPageRows(sessions: number, turns: number) {
  return withMigratedDatabase(
    async ({ database, filename }) => {
      const storage = createConversationArtifactStorage(database);
      const generation = await storage.currentGeneration();
      const name = (session: number) =>
        `saved-${String(session).padStart(3, '0')}`;
      for (let session = 0; session < sessions; session++) {
        await storage.createSession(name(session), generation);
        for (let turn = 0; turn < turns; turn++)
          await saveTurn(
            storage,
            name(session),
            `${name(session)}-${String(turn).padStart(3, '0')}`,
            session * turns + turn,
            `question ${turn}`,
          );
      }
      while (await settleConversationSessionList(database));
      const opened = name(sessions - 1);
      const counter = countRowEvaluations(filename);
      try {
        const reader = createConversationArtifactStorage(counter.database);
        const page = await reader.listTimeline(
          opened,
          0,
          undefined,
          pageSize,
          true,
        );
        expect(page.items).toHaveLength(pageSize);
        const list = await listConversationSessionPage(
          counter.database,
          undefined,
          pageSize,
        );
        expect(list.items).toHaveLength(pageSize);
        expect(list.total).toBe(sessions);
        return {
          historyList: await counter.during(() =>
            listConversationSessionPage(counter.database, undefined, pageSize),
          ),
          historyTitles: await counter.during(() =>
            readConversationSessionTitles(counter.database, list.items),
          ),
          openedPage: await counter.during(() =>
            reader.listTimeline(opened, 0, undefined, pageSize, true),
          ),
          openedNextPage: await counter.during(() =>
            reader.listTimeline(opened, 0, page.nextCursor!, pageSize, true),
          ),
          openedAnswers: await counter.during(() =>
            reader.readSessionPresentationMany(
              opened,
              0,
              page.items.map(item => item.id),
            ),
          ),
        };
      } finally {
        counter.close();
      }
    },
    { file: true },
  );
}

test('first pages evaluate the same number of rows however many conversations and turns are saved', async () => {
  const small = await firstPageRows(8, 12);
  for (const rows of Object.values(small)) expect(rows).toBeGreaterThan(0);
  expect(await firstPageRows(40, 12)).toEqual(small);
  expect(await firstPageRows(8, 60)).toEqual(small);
});
