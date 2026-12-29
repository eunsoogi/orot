import '../testSupport/mockVisitSaveOwners';
import '../testSupport/mockVisitConversationRecords';
import { questions } from '../../../routes/overview/testSupport/visitReplyScripts';
import { visitQuestionTexts } from '../testSupport/visitEarlierResultModel';
import { visitRegenerationPhoto } from '../testSupport/visitRegenerationRecords';
import { createVisitQuestionsBesideEarlierResults } from '../testSupport/visitEarlierResultScene';

jest.setTimeout(30_000);
afterEach(() => jest.restoreAllMocks());

type Input = Parameters<typeof createVisitQuestionsBesideEarlierResults>[0];
const routes = ['on-device', 'anthropic-api', 'account'] as const;
const refused = { status: 'failure', kind: 'validation_failed' };
const drafted = { status: 'answer' };
/** What each route answers. The 8K route does not finish over missing
 * evidence. The other routes show a draft whose citations were checked. */
const answers: Record<string, Record<(typeof routes)[number], object>> = {
  gap: { 'on-device': refused, 'anthropic-api': drafted, account: drafted },
  conflict: {
    'on-device': refused,
    'anthropic-api': refused,
    account: refused,
  },
  'failed read': {
    'on-device': refused,
    'anthropic-api': drafted,
    account: drafted,
  },
};
const missing: Record<string, Input['onPage']> = {
  gap: page => ({
    ...page,
    coverage: page.coverage.map(row => ({
      ...row,
      truncated: true,
      gaps: ['Some saved AI results could not be included.'],
    })),
  }),
  conflict: page => ({ ...page, conflicts: ['Two saved results disagree.'] }),
  'failed read': () => {
    throw new Error('synthetic read failure');
  },
};

describe.each(routes)('Visit Questions on the %s route', model => {
  test.each(
    Object.keys(missing).flatMap(kind =>
      [8, 9].map(earlier => ({ kind, earlier })),
    ),
  )(
    'keeps its answer to a $kind among $earlier earlier results',
    async ({ kind, earlier }) => {
      const { outcome } = await createVisitQuestionsBesideEarlierResults({
        model,
        rows: { earlier, photo: true },
        onPage: missing[kind],
      });
      expect(outcome).toMatchObject(answers[kind]![model]);
    },
  );

  test.each([8, 9])(
    'shows no draft when the cited photo is deleted after a page of %i results was read',
    async earlier => {
      const { outcome, card } = await createVisitQuestionsBesideEarlierResults({
        model,
        rows: { earlier, photo: true },
        onPage: async (page, storage) => {
          await storage.deleteSession(visitRegenerationPhoto.session);
          return page;
        },
      });
      expect(outcome).toMatchObject({
        status: 'failure',
        ...(earlier === 8 ? { kind: 'stale_evidence' } : {}),
      });
      expect(card).not.toContain(visitQuestionTexts.photo);
    },
  );

  test('refuses a question that cites a result the model did not read', async () => {
    const { outcome, card } = await createVisitQuestionsBesideEarlierResults({
      model,
      rows: { earlier: 9, photo: true },
      pages: 1,
      answer: questions('evidence-11'),
    });
    expect(outcome).toEqual(refused);
    expect(card).not.toContain(
      JSON.parse(questions().text!).value.questions[0].questionText,
    );
  });
});
