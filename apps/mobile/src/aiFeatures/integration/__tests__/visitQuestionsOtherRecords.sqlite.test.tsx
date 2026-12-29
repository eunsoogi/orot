import '../testSupport/mockVisitSaveOwners';
import '../testSupport/mockVisitConversationRecords';
import { NO_SUPPORTED_OVERVIEW_VISIT_TOPIC } from '../../../agent/visitQuestions/completeOverviewVisitContract';
import { clarify } from '../../../routes/overview/testSupport/visitReplyScripts';
import { visitQuestionTexts } from '../testSupport/visitEarlierResultModel';
import {
  createVisitQuestionsBesideEarlierResults,
  earlierResultsBesideDrafts,
} from '../testSupport/visitEarlierResultScene';

jest.setTimeout(30_000);
afterEach(() => jest.restoreAllMocks());

const routes = ['on-device', 'anthropic-api', 'account'] as const;

describe.each(routes)('Visit Questions on the %s route', model => {
  test.each([25, 50])(
    'still drafts with %i earlier results and no photo',
    async earlier => {
      const { outcome, card } = await createVisitQuestionsBesideEarlierResults({
        model,
        rows: { earlier },
      });
      expect(outcome.status).toBe('answer');
      expect(card).toContain(visitQuestionTexts.sleep);
    },
  );

  test.each([25, 50])(
    'still drafts with a meal, a photo and %i earlier results',
    async earlier => {
      const { outcome, card } = await createVisitQuestionsBesideEarlierResults({
        model,
        rows: { earlier, photo: true, meal: true },
      });
      expect(earlierResultsBesideDrafts(outcome)).toEqual([earlier, earlier]);
      expect(card).toContain(visitQuestionTexts.meal);
      expect(card).toContain(visitQuestionTexts.photo);
    },
  );

  test.each([0, 8, 9])(
    'accepts that no topic is useful beside %i earlier results',
    async earlier => {
      const { outcome, card } = await createVisitQuestionsBesideEarlierResults({
        model,
        rows: { earlier, photo: true },
        answer: clarify(NO_SUPPORTED_OVERVIEW_VISIT_TOPIC),
      });
      expect(outcome).toEqual({
        status: 'insufficient',
        visitNoSupportedTopic: true,
      });
    },
  );
});
