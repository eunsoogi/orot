import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/localAndMemoryStorage';
import { pairRows } from '../../../test-support/pairRows';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import {
  everyRead,
  pastRecord,
  usable,
  type ReviewMemoryScene,
} from '../../agent/visitQuestions/testSupport/reviewMemoryScene';
import {
  saveSecondQuestion,
  withReviewOverResults,
} from '../../agent/visitQuestions/testSupport/reviewOverResults';
import { setupCarriedSummary } from '../carriedSummarySchema';
import {
  publishCarriedSummary,
  readCarriedSummary,
} from '../carriedSummaryStore';
import { storedRows, turnAt } from '../testSupport/closedAnswers';
import type { Fixture } from '../testSupport/closingReasons';
import {
  correctSentence,
  recordId,
  recording,
  recordSource,
  saveRecording,
  sentenceSource,
  type RecordSource,
} from '../testSupport/correctedSentences';
import { deleteSource } from '../testSupport/questionsOverDeletedRecord';
import {
  resultKinds,
  resultState as state,
  saveResult,
  type ResultKind,
  type SavedResult,
} from '../testSupport/resultsOverSentence';

jest.mock('../../rag/localE5RagService', () => ({
  createLocalE5RagService: jest.fn(),
}));

type Scene = ReviewMemoryScene;
const sources = {
  sentence: sentenceSource,
  'record made from it': recordSource,
};
type Used = keyof typeof sources;
const cases = resultKinds.flatMap(kind =>
  (Object.keys(sources) as Used[]).map(used => [kind, used] as const),
);

/** A visit question, and so a memory, that rests on the result. */
const questionOver = (
  s: Scene,
  { kind, id, revision, reference }: SavedResult,
) =>
  saveSecondQuestion(s, {
    generatedArtifactSources: [
      { kind, id, revision, type: reference.locator.type },
    ],
  });
const over = (
  kind: ResultKind,
  source: (f: Fixture) => Promise<RecordSource>,
  run: (s: Scene, f: Fixture, saved: SavedResult) => Promise<void>,
) =>
  withReviewOverResults(async (s, f) => {
    await saveRecording(f);
    const saved = await saveResult[kind](f, await source(f), 'used');
    await questionOver(s, saved);
    expect(await s.aiReads()).toEqual(everyRead('v0,v2'));
    expect(await state.open(f, saved)).toBe(true);
    expect(await state.read(f, saved)).toBe(true);
    await run(s, f, saved);
  });

test.each(cases)(
  'correcting a sentence closes the %s over the %s, and the memory above it',
  (kind, used) =>
    over(kind, sources[used], async (s, f, saved) => {
      const [row, memories] = [await state.row(f, saved), await s.stored()];
      await correctSentence(f);
      // The correction writes the mark. No later read is needed.
      expect(await state.marked(f, saved)).toBe(true);
      expect(await state.open(f, saved)).toBe(false);
      expect(await state.read(f, saved)).toBe(false);
      expect(await s.aiReads()).toEqual(everyRead());
      // The result and the memory stay stored, and the person still sees both.
      expect(await state.row(f, saved)).toEqual(row);
      expect(await s.stored()).toEqual(memories);
      expect(await s.listed()).toContainEqual(pastRecord('v0,v2'));
    }),
);

const unused: [string, (f: Fixture) => Promise<unknown>][] = [
  ['another sentence is corrected', f => correctSentence(f, 1)],
  [
    'the record of another sentence is edited',
    async f => {
      const record = await f.repository.get('health_observation', recordId(1));
      await f.repository.put('health_observation', {
        ...record!,
        value: { kind: 'text', text: '고친 합성 계획' },
      });
    },
  ],
];
test.each(
  pairRows(cases, unused).map(([row, change]) => [...row, ...change] as const),
)('the %s over the %s stays in use when %s', (kind, used, _name, change) =>
  over(kind, sources[used], async (s, f, saved) => {
    await change(f);
    expect(await state.marked(f, saved)).toBe(false);
    expect(await state.open(f, saved)).toBe(true);
    expect(await state.read(f, saved)).toBe(true);
    expect(await s.aiReads()).toEqual(everyRead('v0,v2'));
    expect(await s.listed()).toContainEqual(usable('v0,v2'));
  }),
);

/** A result that stored only the ID of the recording. */
const originalOnly = async (f: Fixture): Promise<RecordSource> => {
  const source = await sentenceSource(f);
  const records = source.records.filter(({ id }) => id === recording);
  const { revision } = records[0]!;
  return {
    records,
    reference: {
      ...source.reference,
      ...{ sourceId: recording, evidenceId: recording },
      ...{ sourceRevision: revision, evidenceRevision: revision },
    },
  };
};
test('a result that names only the recording stays open until that is deleted', () =>
  over('summary', originalOnly, async (s, f, saved) => {
    await correctSentence(f);
    expect(await state.marked(f, saved)).toBe(false);
    expect(await s.aiReads()).toEqual(everyRead('v0,v2'));
    await deleteSource(
      { database: s.database, repository: s.records } as never,
      recording,
      false,
    );
    expect(await state.open(f, saved)).toBe(false);
    expect(await s.aiReads()).toEqual(everyRead());
  }));

test.each(resultKinds)(
  'the %s over a corrected sentence stays open until the next correction',
  kind =>
    withReviewOverResults(async (_s, f) => {
      await saveRecording(f);
      await correctSentence(f);
      const source = await sentenceSource(f, 2);
      const saved = await saveResult[kind](f, source, 'used');
      await correctSentence(f, 1);
      expect(await state.open(f, saved)).toBe(true);
      expect(await state.read(f, saved)).toBe(true);
      await correctSentence(f, 0, 2);
      expect(await state.marked(f, saved)).toBe(true);
      expect(await state.open(f, saved)).toBe(false);
      expect(await state.read(f, saved)).toBe(false);
    }),
);

test.each([
  ['the used sentence', 0, []],
  ['another sentence', 1, ['Zaubernuss']],
] as const)(
  'the short text for the next conversation, written from a Daily Summary, after %s is corrected',
  (_name, corrected, claims) =>
    over('daily', sentenceSource, async (_s, f, { id }) => {
      await f.db.transaction(setupCarriedSummary);
      await publishCarriedSummary(f.db, {
        claims: ['Zaubernuss'],
        sources: [{ kind: 'daily', id, revision: '' }],
        settled: [],
        createdAt: turnAt(4),
      });
      expect((await readCarriedSummary(f.db))?.claims).toHaveLength(1);
      await correctSentence(f, corrected);
      // Nothing has read it since the correction.
      const { rows } = await f.db.execute(
        "SELECT 1 FROM carried_summary WHERE body LIKE '%Zaubernuss%'",
      );
      expect(rows).toHaveLength(claims.length);
      expect((await readCarriedSummary(f.db))?.claims ?? []).toEqual(claims);
    }),
);

test('a correction that is rolled back leaves every result as it was', () =>
  over('answer', sentenceSource, async (s, f, saved) => {
    const before = await storedRows(f.db);
    const failing: SqlDatabase = {
      ...f.db,
      transaction: work =>
        f.db.transaction(async tx => {
          await work(tx);
          throw new Error('Synthetic failure.');
        }),
    };
    await expect(
      correctSentence({ repository: createRecordRepository(failing) }),
    ).rejects.toThrow('Synthetic failure.');
    expect(await storedRows(f.db)).toBe(before);
    expect(await state.open(f, saved)).toBe(true);
    expect(await s.aiReads()).toEqual(everyRead('v0,v2'));
  }));
