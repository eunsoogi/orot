import '../testSupport/remoteConversationKeychain';
import { withPromptCheckpointFile } from '../../../storage/testSupport/promptCheckpointSessions';
import { summarizeVisitAnswer } from '../../../storage/testSupport/visitAnswerSummary';
import {
  deleteQuestions,
  named,
  opening,
  placesOf,
  questionText,
  saveVisitAnswer,
  type QuestionId,
} from '../../../storage/testSupport/visitAnswerWithFiveQuestions';
import { selectableModels } from '../testSupport/closedAnswerRoutes';
import {
  blocksIn,
  restartedConversation,
} from '../testSupport/restartedConversation';

type App = Awaited<ReturnType<typeof restartedConversation>>;

/** The summary for the next session repeats one question of the answer. */
const summarize = async (app: App, question: QuestionId) =>
  expect(
    await summarizeVisitAnswer(app, `Summary of ${questionText(question)}`),
  ).toBe(true);

/** The questions that the requests of the next message name, and how many
 * summaries its first request holds. */
async function next(app: App) {
  const { outcome, sent } = await app.ask();
  expect(outcome).toMatchObject({ status: 'answer' });
  expect(sent.join()).not.toContain('Opening that repeats');
  return [named(sent), blocksIn(sent[0]!).length];
}

test.each(selectableModels)(
  '%s: the requests of a new session hold no text of a deleted question',
  model =>
    withPromptCheckpointFile(async path => {
      const app = await restartedConversation(path, model, 1);
      try {
        await saveVisitAnswer(app, {
          sessionId: app.session.id,
          createdAt: '2026-12-01T00:30:00.000Z',
          initialResponse: opening,
        });
        // Deleted before the restart: the summary that waits for it goes.
        await summarize(app, 'q4');
        await deleteQuestions(app.db, 'q4');
        await app.restart();
        expect(await next(app)).toEqual([[], 0]);

        // Deleted in a session that already started with its summary.
        await summarize(app, 'q5');
        await app.restart();
        expect(await next(app)).toEqual([['MARKER-5'], 1]);
        await deleteQuestions(app.db, 'q5');
        expect(await next(app)).toEqual([[], 0]);
        await app.restart();
        expect(await next(app)).toEqual([[], 0]);
        expect(await placesOf(app.db, /MARKER-[45]/)).toEqual([]);

        // The answer with its other questions can still be summarized.
        await summarize(app, 'q1');
        await app.restart();
        expect(await next(app)).toEqual([['MARKER-1'], 1]);
      } finally {
        app.close();
      }
    }),
  120_000,
);
