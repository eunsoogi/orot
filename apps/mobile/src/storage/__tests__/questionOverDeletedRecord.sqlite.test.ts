import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/localAndMemoryStorage';
import {
  deleteSource,
  questionsOver,
  recordChanges,
} from '../testSupport/questionsOverDeletedRecord';
import {
  bases,
  citedResults,
  documentId,
  saveCitedResult,
  type CitedResult,
} from '../testSupport/resultsForVisitQuestions';
import { withSavedReports } from '../testSupport/savedReportsOverOneRecord';
import {
  answerQuestion,
  everyReader,
  readersOf,
  type Opened,
} from '../testSupport/savedVisitQuestion';

jest.mock('../../agent/execution/consentFingerprint', () => ({
  fingerprintConsentSnapshot: async (value: string) =>
    require('node:crypto').createHash('sha256').update(value).digest('hex'),
}));
jest.mock('../../rag/localE5RagService', () => ({
  createLocalE5RagService: jest.fn(),
}));

const changes = {
  record: recordChanges,
  document: {
    nothing: async () => {},
    'deletion stopped': (o: Opened) => deleteSource(o, documentId, true),
    'deletion finished': (o: Opened) => deleteSource(o, documentId, false),
  },
};
const unharmed = ['nothing', 'another kind marked'];

test.each(
  bases.flatMap(basis =>
    Object.entries<(o: Opened) => Promise<unknown>>(changes[basis]).flatMap(
      ([how, change]) =>
        (Object.keys(citedResults) as CitedResult[]).map(
          name => [name, basis, how, change] as const,
        ),
    ),
  ),
)('a question that cites %s over a %s: %s', (name, basis, how, change) =>
  withSavedReports(
    f => saveCitedResult(f, name, basis),
    async opened => {
      const kept = unharmed.includes(how);
      const { offer, save } = await questionsOver(opened, name);
      const source = (await offer())!;
      expect(await save('earlier', source)).toBe('saved');
      await answerQuestion(opened, 'earlier');
      expect(await readersOf(opened, 'earlier')).toEqual(everyReader);
      const stored = await opened.repository.get('visit_question', 'earlier');

      // The question was written before the deletion, so it is still saved.
      const during = await save('during', source, () => change(opened));
      expect([during, await save('later', source)]).toEqual(['saved', 'saved']);
      expect(Boolean(await offer())).toBe(kept);
      expect(await readersOf(opened, 'earlier')).toEqual(
        kept ? everyReader : [],
      );
      expect(await opened.repository.get('visit_question', 'earlier')).toEqual(
        stored,
      );
    },
  ),
);
