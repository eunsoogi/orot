// Synthetic data only: what a stored visit turn keeps of its generation, and
// what a card with a save action gets back from it after a restart.
import { mockNativeModulePerTest } from '../../../../test-support/installNativeModule';
import { decodeConversationArtifact as readerWithoutTheField } from '../../../../test-support/conversationDecodeOriginal';
import { withReopenableDatabase } from '../../../../test-support/withMigratedDatabase';
import { prepareQuestionGenerations } from '../../../agent/visitQuestions/generationMetadata';
import {
  mealNotice,
  photoNotice,
  undatedDocumentText,
} from '../../../agent/visitQuestions/testSupport/notedVisitQuestionFixture';
import { candidate } from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import {
  createInlineVisitReview,
  inlineReviewSelection,
  inlineReviewToggle,
} from '../../../nextVisitQuestions/inlineVisitReview';
import type { EvidenceCaveat } from '../../../nextVisitQuestions/types';
import { createConversationArtifactDiscovery } from '../conversationArtifactDiscovery';
import { generatedVisitFixtureResult } from '../testSupport/expectPreparedVisitDisplayParity';
import {
  putVisitRecords,
  sha256,
  visitTurnLaunch,
} from '../testSupport/storedVisitTurn';

const setFingerprint = mockNativeModulePerTest('OrotConsentFingerprint');

const answer = '준비했어요';
const signal = new AbortController().signal;
type Launch = ReturnType<typeof visitTurnLaunch>;

beforeEach(() => {
  jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-10-07T04:00:00Z'));
  setFingerprint({ sha256: async (text: string) => sha256(text) });
});
afterEach(() => jest.restoreAllMocks());

/** A finished run whose one new question cites an undated document. */
function notedResult(
  caveats: readonly EvidenceCaveat[],
  notices: readonly string[],
) {
  const question = {
    ...candidate,
    citations: [{ ...candidate.citations[0]!, content: undatedDocumentText }],
  };
  return {
    ...generatedVisitFixtureResult(),
    review: createInlineVisitReview(
      'session:turn',
      [],
      [question],
      caveats,
      () => 'new-question',
      caveats,
      notices,
    ),
  } as ReturnType<typeof generatedVisitFixtureResult>;
}

/** Writes one turn, optionally in the form of another version, then runs the
 * check as a new launch over the same file. Reading may change no stored row. */
const afterRestart = (
  result: ReturnType<typeof notedResult>,
  check: (launch: Launch, serialized: string) => Promise<unknown>,
  form: (turn: Record<string, unknown>) => unknown = turn => turn,
) =>
  withReopenableDatabase(async connection => {
    await putVisitRecords(connection.database);
    const first = visitTurnLaunch(connection.database);
    const append = first.storage.append.bind(first.storage);
    jest
      .spyOn(first.storage, 'append')
      .mockImplementation(turn => append(form({ ...turn }) as typeof turn));
    const serialized = await first.write(result, answer);
    connection.reopen();
    const launch = visitTurnLaunch(connection.database);
    const before = await launch.rows();
    await check(launch, serialized);
    expect(await launch.rows()).toEqual(before);
  });

/** The generation data that a save of the restored new question would store. */
async function savedGenerations(launch: Launch) {
  const { review } = (await launch.restore())!;
  const [item] = review.items;
  expect(item).toMatchObject({ origin: 'candidate', selected: false });
  const selection = inlineReviewSelection(
    inlineReviewToggle(review, item!.question.identity!.id),
  )!;
  return prepareQuestionGenerations({
    questions: selection.questions,
    expectedSavedQuestions: selection.expectedSavedQuestions,
    generationCaveats: selection.generationMetadata?.caveats,
    generationQuestionIds: selection.generationMetadata?.questionIds,
    generationNotices: selection.generationMetadata?.localNotices,
  });
}

test('a card restored for saving carries the caveats, the notices and the document mark', () =>
  afterRestart(
    notedResult(
      ['conflicting_records', 'conflicting_records'],
      [photoNotice, mealNotice],
    ),
    async (launch, serialized) => {
      expect(JSON.parse(serialized).visitQuestionGeneration).toEqual({
        version: 1,
        caveats: ['conflicting_records'],
        notices: [photoNotice, mealNotice],
      });
      expect(await savedGenerations(launch)).toEqual([
        expect.objectContaining({
          version: 1,
          caveats: ['conflicting_records'],
          notices: [photoNotice, mealNotice],
          sources: [expect.objectContaining({ examDateUnknown: true })],
        }),
      ]);
    },
  ));

test('a run without caveats and notices is stored as such', () =>
  afterRestart(notedResult([], []), async (launch, serialized) => {
    expect(JSON.parse(serialized).visitQuestionGeneration).toEqual({
      version: 1,
      caveats: [],
    });
    expect(await savedGenerations(launch)).toEqual([
      expect.objectContaining({ version: 1, caveats: [] }),
    ]);
  }));

test('notes outside the limits do not cost the questions', () =>
  afterRestart(
    notedResult(['conflicting_records'], ['가'.repeat(401)]),
    async (launch, serialized) => {
      expect(JSON.parse(serialized)).not.toHaveProperty(
        'visitQuestionGeneration',
      );
      expect((await launch.restore())?.review.items).toHaveLength(1);
    },
  ));

const withoutField = ({
  visitQuestionGeneration: _field,
  ...turn
}: Record<string, unknown>) => turn;

const withField = (value: unknown) => (turn: Record<string, unknown>) => ({
  ...turn,
  visitQuestionGeneration: value,
});
const damaged = { version: 1, caveats: 'conflicting_records' };
const otherForms: [string, (turn: Record<string, unknown>) => unknown][] = [
  ['made before the field', withoutField],
  ['with damaged data', withField(damaged)],
  ['with no data', withField(null)],
  ['of an unknown version', withField({ version: 2, caveats: [] })],
  [
    'with an unknown entry',
    withField({ version: 1, caveats: [], later: true }),
  ],
];

test.each(otherForms)(
  'a turn %s keeps its questions and is saved without notes',
  (_name, form) =>
    afterRestart(
      notedResult(['conflicting_records'], [photoNotice]),
      async launch => {
        const { review } = (await launch.restore())!;
        expect(review.items[0]?.question.questionText).toBe(
          candidate.questionText,
        );
        expect(review.generationMetadata).toBeUndefined();
        expect(await savedGenerations(launch)).toEqual([undefined]);
      },
      form,
    ),
);

test('the field is the only change of the stored turn, and a reader that does not know it reads the turn', () =>
  afterRestart(
    {
      ...generatedVisitFixtureResult(),
      review: {
        ...generatedVisitFixtureResult().review,
        generationMetadata: {
          questionIds: ['synthetic-question-1'],
          caveats: ['conflicting_records'],
        },
      },
    } as ReturnType<typeof generatedVisitFixtureResult>,
    async (_launch, serialized) => {
      const turn = JSON.parse(serialized);
      expect(turn).toHaveProperty('visitQuestionGeneration');
      const earlier = withoutField(turn);
      // The digest of the same turn as written by the app before the field.
      expect(sha256(JSON.stringify(earlier))).toBe(
        'f9ec3624b21e534658ac115885938843b8fe0c87937efb264b1979b9f9bc6e21',
      );
      const read = readerWithoutTheField(serialized);
      expect(read).toMatchObject(earlier);
      expect(read?.visitQuestions?.candidates).toHaveLength(2);
    },
  ));

test('a model reads the same content with and without the stored notes', async () => {
  const contents: string[] = [];
  for (const form of [undefined, withoutField])
    await afterRestart(
      notedResult(['conflicting_records'], [photoNotice]),
      async ({ database, storage, registry, data }, serialized) => {
        expect('visitQuestionGeneration' in JSON.parse(serialized)).toBe(!form);
        const read = createConversationArtifactDiscovery({
          database,
          storage,
          registry,
          data,
        });
        const answerRead = await read.readForModel('turn', signal);
        const questionsRead = await read.read('turn', signal, true);
        expect(questionsRead?.content.answer).toContain(candidate.questionText);
        // The text that a later message of the same conversation sends along.
        const history = await storage.readProtectedPromptHistoryWindow(
          'session',
          0,
          ['turn'],
          signal,
        );
        expect(history?.turns).toHaveLength(1);
        contents.push(
          JSON.stringify([
            answerRead?.content,
            questionsRead?.content,
            history?.turns,
          ]),
        );
      },
      form,
    );
  expect(contents[0]).toBe(contents[1]);
  expect(contents[0]).not.toContain('conflicting_records');
});
