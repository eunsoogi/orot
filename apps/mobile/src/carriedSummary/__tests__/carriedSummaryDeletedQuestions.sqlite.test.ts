import '../../../test-support/mocks/conversationExecution';
import { startConversationSession } from '../../storage/conversationSessionStarts';
import {
  deleteQuestions,
  named,
  placesOf,
  questionText,
  saveVisitAnswer,
} from '../../storage/testSupport/visitAnswerWithFiveQuestions';
import {
  later,
  routeNames,
  routes,
  settle,
  summaryAnswer,
  withCarriedSummary,
  type CarriedSummaryHarness,
} from '../testSupport/carriedSummaryHarness';

const saveAnswer = (f: CarriedSummaryHarness) =>
  saveVisitAnswer(
    { db: f.database, storage: f.storage },
    { sessionId: 'session', createdAt: later(10) },
  );

describe.each(routeNames)('%s', route => {
  test('the summary goes with a deleted question, and the next one is written without it', () =>
    withCarriedSummary(routes[route], async f => {
      const claim = `Summary of ${questionText('q4')}`;
      f.respond(() => summaryAnswer(claim));
      await saveAnswer(f);
      await settle();
      expect(await f.summary()).toEqual([claim]);
      expect(named(f.input())).toContain('MARKER-4');
      // A session that starts now keeps its own copy of the summary.
      await f.database.transaction(tx =>
        startConversationSession(tx, 'session'),
      );
      expect((await placesOf(f.database, /MARKER-4/)).join()).toContain(
        'carried_session_summaries',
      );
      await deleteQuestions(f.database, 'q4');
      expect(await f.summary()).toBeUndefined();
      expect(await placesOf(f.database, /MARKER-4/)).toEqual([]);

      f.respond(() => summaryAnswer('Next summary'));
      await f.possibility();
      await settle();
      expect(await f.summary()).toEqual(['Next summary']);
      expect(named(f.input())).toEqual([
        'MARKER-1',
        'MARKER-2',
        'MARKER-3',
        'MARKER-5',
      ]);
    }));

  test('a summary whose request read a question that is deleted meanwhile is not stored', () =>
    withCarriedSummary(routes[route], async f => {
      f.respond(async () => {
        await deleteQuestions(f.database, 'q4');
        return summaryAnswer(`Summary of ${questionText('q4')}`);
      });
      await saveAnswer(f);
      await settle();
      expect(f.requests).toHaveLength(1);
      expect(named(f.input())).toContain('MARKER-4');
      expect(await f.summary()).toBeUndefined();
      expect(await placesOf(f.database, /MARKER-4/)).toEqual([]);
    }));
});
