import '../../../test-support/mocks/localE5Backend';
import '../../../test-support/mocks/ownedRepositories';
import '../../../test-support/mocks/typedDeviceKeychain';
import '../../memory/testSupport/mockLookupStorage';
import '../testSupport/mockLookupCallOwners';
import {
  answerCitingQuestion,
  citingQuestion,
  removeCited,
  saveCitingQuestion,
  type Cited,
  type Removal,
} from '../testSupport/citingQuestion';
import { lookupCallStore } from '../testSupport/lookupCallStore';
import {
  conversationLookup,
  everyLookup,
  lookups,
} from '../testSupport/recordLookups';

// Each case opens its own synthetic database and one call.
jest.setTimeout(60_000);

const { marker, answerMarker } = citingQuestion;
const cited: readonly Cited[] = [
  'a heart rate from Apple Health',
  'a blood pressure from Apple Health',
  'a medication from Apple Health',
  'a dose from Apple Health',
  'a typed measurement',
];

test.each([
  { source: cited[0]!, answered: false },
  ...cited.map(source => ({ source, answered: true })),
])(
  'a question over $source is an ordinary result, answered: $answered',
  async ({ source, answered }) => {
    const store = await lookupCallStore();
    try {
      await saveCitingQuestion(store.records, source, 'visit-9');
      if (answered) await answerCitingQuestion(store.database, 'visit-9');
      const found = await everyLookup(answered);
      for (const [query, words] of [
        [marker, citingQuestion.text],
        ...(answered ? [[answerMarker, answerMarker] as const] : []),
      ] as const)
        expect(
          found
            .filter(row => row.query === query && row.text.includes(words))
            .map(({ by }) => by),
        ).toEqual(lookups);
      expect(found.filter(({ count }) => count < 2)).toEqual([]);
    } finally {
      store.close();
    }
  },
);

test.each([
  ...cited.map(source => ({ source, how: 'deleted' as Removal })),
  { source: cited[0]!, how: 'replaced by a new sample' as const },
  { source: cited[1]!, how: 'deleted with its whole reading' as const },
  { source: cited[1]!, how: 'replaced by a new sample' as const },
])(
  'a question over $source that was $how is left out alone',
  async ({ source, how }) => {
    const store = await lookupCallStore();
    try {
      const row = await saveCitingQuestion(store.records, source, 'visit-9');
      await answerCitingQuestion(store.database, 'visit-9');
      const before = await everyLookup(true);
      await removeCited(store.records, row, how);
      const after = await everyLookup(true);
      for (const { text } of after) {
        expect(text).not.toContain(marker);
        expect(text).not.toContain(answerMarker);
      }
      // Another record takes each free place.
      expect(after.map(({ count }) => count)).toEqual(
        before.map(({ count }) => count),
      );
      expect(
        await store.records.get('visit_question', citingQuestion.id),
      ).not.toBeNull();
    } finally {
      store.close();
    }
  },
);

test.each(cited)(
  'a result is refused when %s is deleted between the lookup and its use',
  async source => {
    const store = await lookupCallStore();
    try {
      const row = await saveCitingQuestion(store.records, source, 'visit-9');
      await answerCitingQuestion(store.database, 'visit-9');
      const lookup = await conversationLookup('in the cloud');
      const found = await lookup.read(answerMarker);
      const isAnswer = ({ content }: (typeof found)[number]) =>
        content.includes(answerMarker);
      const isQuestion = (item: (typeof found)[number]) =>
        item.content.includes(marker) && !isAnswer(item);
      expect([found.some(isQuestion), found.some(isAnswer)]).toEqual([
        true,
        true,
      ]);
      // Each of the two refuses the result by itself.
      const results = [isAnswer, isQuestion].map(other =>
        found.filter(item => !other(item)),
      );
      for (const items of results)
        expect(await lookup.current(items)).toBe(true);
      await removeCited(store.records, row);
      for (const items of results)
        expect(await lookup.current(items)).toBe(false);
    } finally {
      store.close();
    }
  },
);
