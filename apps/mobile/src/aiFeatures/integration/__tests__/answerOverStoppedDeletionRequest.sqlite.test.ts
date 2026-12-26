import '../../../../test-support/mocks/localAndMemoryStorage';
import '../testSupport/remoteConversationKeychain';
import {
  answersOverSource,
  builtOnNames,
  deletionStateNames,
  sourceKinds,
  type BuiltOn,
  type DeletionState,
  type SourceKind,
} from '../../../storage/testSupport/answersOverDeletedSource';
import {
  places,
  shownAnswers,
  turnText,
} from '../../../storage/testSupport/closedAnswers';
import {
  conversationAnswer,
  conversationServices,
  selectableModels,
  selectSyntheticModel,
  turnsIn,
  type SelectableModel,
} from '../testSupport/closedAnswerRoutes';

jest.mock('../../../rag/localE5RagService', () => ({
  createLocalE5RagService: jest.fn(),
}));

const notice = '확인할 수 없는 일부 이전 대화는 답변에 반영하지 않았어요.';
const lookup = 'local-conversation-artifacts';
const ways = ['typed', 'after a restart', 'elsewhere'] as const;

/** Which answers the next message sends to the model, and whether the person
 * reads that some were left out. From elsewhere, the model looks them up. */
async function next(
  model: SelectableModel,
  kind: SourceKind,
  on: BuiltOn,
  state?: DeletionState,
) {
  const f = await answersOverSource(kind, on);
  let looked = false;
  const { bodies, restore } = await selectSyntheticModel(model, body => {
    if (looked || !body.includes(lookup)) return conversationAnswer;
    looked = true;
    return { id: 'call_1', name: lookup, arguments: { query: 'ANSWER' } };
  });
  try {
    if (state) await f.deletion(state);
    const shown = await shownAnswers(f);
    const seen: Record<string, unknown> = {};
    for (const way of ways) {
      looked = way !== 'elsewhere';
      const from = bodies.length;
      const outcome = await conversationServices(f, {
        loadStaleArtifacts: async () => [],
      }).sendRagMessage('고마워요.', [], new AbortController().signal, {
        inputOrigin: 'composer',
        suppressContextualOpening: true,
        retentionSession: {
          id: way === 'elsewhere' ? 'elsewhere' : 'selected',
          version: 0,
        },
        ...(way === 'typed' && {
          retainedHistory: places.map(id => ({
            id,
            question: turnText(id).question,
          })),
        }),
      });
      // The synthetic answer cites nothing, so it is not enough after a lookup.
      expect(outcome.status).toBe(
        way === 'elsewhere' ? 'insufficient' : 'answer',
      );
      expect(looked).toBe(true);
      seen[way] = {
        sent: turnsIn(bodies.slice(from).join(), places),
        notice: outcome.status === 'answer' && outcome.answer.includes(notice),
      };
    }
    // Reading for a model takes nothing off the screen.
    expect(await shownAnswers(f)).toEqual(shown);
    expect(shown).toEqual([...places]);
    return seen;
  } finally {
    restore();
    jest.restoreAllMocks();
    f.close();
  }
}

const all = { sent: [...places], notice: false };
const farOnly = (told: boolean) => ({
  typed: { sent: ['far'], notice: told },
  'after a restart': { sent: ['far'], notice: false },
  elsewhere: { sent: ['far'], notice: false },
});

describe.each(sourceKinds)('a deleted %s', kind => {
  describe.each(builtOnNames)('an answer built on %s', on => {
    test('is sent while nothing is deleted', async () => {
      expect(await next('openai', kind, on)).toEqual({
        typed: all,
        'after a restart': all,
        elsewhere: all,
      });
    });

    // What was built on a period has no mark of its own (#4624).
    test.each(deletionStateNames)('is in no request: %s', async state => {
      expect(await next('openai', kind, on, state)).toEqual(
        farOnly(!on.includes('period')),
      );
    });
  });
});

test.each(selectableModels)(
  'every model gets the same after the first step: %s',
  async model => {
    expect(
      await next(model, 'document', 'its text', 'stopped after the first step'),
    ).toEqual(farOnly(true));
  },
);
