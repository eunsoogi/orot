import '../testSupport/remoteConversationKeychain';
import {
  answersBefore,
  places,
  turnText,
  type ClosingReason,
} from '../../../storage/testSupport/closedAnswers';
import {
  changesThatKeepAnswers,
  citedOverPeriod,
} from '../../../storage/testSupport/closingReasonsThroughReports';
import { setup } from '../../../storage/testSupport/conversationHistoryDisplayFixture';
import {
  conversationAnswer,
  conversationServices,
  selectSyntheticModel,
  selectableModels,
  turnsIn,
  type SelectableModel,
} from '../testSupport/closedAnswerRoutes';
import { pairRows } from '../../../../test-support/pairRows';

const notice = '확인할 수 없는 일부 이전 대화는 답변에 반영하지 않았어요.';
type Answers = Awaited<ReturnType<typeof answersBefore>>;

async function next(
  f: Answers,
  model: SelectableModel,
  named: readonly string[] | undefined,
) {
  const { bodies, restore } = await selectSyntheticModel(
    model,
    () => conversationAnswer,
  );
  try {
    const outcome = await conversationServices(f).sendRagMessage(
      '고마워요.',
      [],
      new AbortController().signal,
      {
        inputOrigin: 'composer',
        suppressContextualOpening: true,
        retentionSession: { id: 'selected', version: 0 },
        ...(named
          ? {
              retainedHistory: named.map(id => ({
                id,
                question: turnText(id).question,
              })),
            }
          : {}),
      },
    );
    if (outcome.status !== 'answer') throw new Error('Expected an answer.');
    return {
      sent: turnsIn(bodies.join(), places),
      mark: /priorDialogueOmitted\\*":true/u.test(bodies[0]!),
      notice: outcome.answer.includes(notice),
    };
  } finally {
    restore();
    jest.restoreAllMocks();
  }
}

/** The turns that the screen names, or none after a restart. */
const ways = [places, undefined];
/** Quietly closed inputs and one final deletion with a persisted withdrawal. */
const closed: readonly ClosingReason[] = [
  'record of the cited period edited',
  'built on an answer of a deleted conversation',
  'research missing',
];

test.each(pairRows(selectableModels, closed))(
  '%s: closed turns stay out of the request and only named withdrawals show a notice: %s',
  async (model, reason) => {
    const f = await answersBefore(reason);
    try {
      await f.closeNow();
      for (const named of ways)
        expect(await next(f, model, named)).toEqual({
          sent: ['far'],
          mark: true,
          notice:
            named !== undefined &&
            reason === 'built on an answer of a deleted conversation',
        });
    } finally {
      f.close();
    }
  },
);

test.each(selectableModels)(
  '%s: the notice stays where the screen showed it before',
  async model => {
    const f = await answersBefore('cited record edited');
    try {
      expect(await next(f, model, places)).toMatchObject({ notice: false });
      await f.closeNow();
      // The answer that cited the edited record has a mark of its own.
      expect(await next(f, model, places)).toEqual({
        sent: ['far'],
        mark: true,
        notice: true,
      });
      expect(await next(f, model, undefined)).toMatchObject({ notice: false });
    } finally {
      f.close();
    }
  },
);

test('Private Cloud Compute gets every open turn of a session, so no older one is noticed', async () => {
  const f = await answersBefore('research missing', 'near', { later: 2 });
  try {
    // Five turns, one more than the latest four.
    expect(await next(f, 'pcc', undefined)).toMatchObject({ notice: false });
    await f.closeNow();
    // Two are closed, and the screen says nothing about these either.
    expect(await next(f, 'pcc', undefined)).toMatchObject({
      mark: true,
      notice: false,
    });
  } finally {
    f.close();
  }
});

/** The person asked about health records, so the answer cites the period of
 * the lookup, or a saved report over that period. */
async function answersOver(cited: keyof typeof citedOverPeriod) {
  const f = await setup();
  const source = await citedOverPeriod[cited](f);
  await f.save('near', {
    ...turnText('near'),
    sources: [source],
    citations: [source.reference],
  });
  return { ...f, closeNow: async () => undefined };
}
describe.each(Object.keys(citedOverPeriod) as (keyof typeof citedOverPeriod)[])(
  'an answer over a period stays, through: %s',
  cited => {
    test.each(Object.entries(changesThatKeepAnswers))(
      '%s',
      async (_, change) => {
        const f = await answersOver(cited);
        try {
          await change(f);
          for (const model of cited === 'period'
            ? selectableModels
            : (['claude'] as const))
            expect(await next(f, model, undefined)).toEqual({
              sent: ['near'],
              mark: false,
              notice: false,
            });
        } finally {
          f.close();
        }
      },
    );
  },
);
