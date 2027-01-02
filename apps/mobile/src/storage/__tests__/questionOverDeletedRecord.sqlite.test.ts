import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/localAndMemoryStorage';
import { pairRows } from '../../../test-support/pairRows';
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
/** The same reason, and so the same text, as when the finished deletion closed
 * a result of this kind before. */
const refusal = (name: CitedResult) =>
  name.startsWith('research') ? 'source_deleted' : 'evidence_changed';

const rows = bases.flatMap(basis =>
  Object.entries<(o: Opened) => Promise<unknown>>(changes[basis]).map(
    ([how, change]) => [basis, how, change] as const,
  ),
);
/** Every change and every cited result once, with and without harm. The last
 * change goes first, so research meets the deleted record and the daily report
 * a marked one: each has its own check for that. */
const paired = (harm: boolean) => {
  const own = rows.filter(([, how]) => unharmed.includes(how) !== harm);
  return pairRows(Object.keys(citedResults) as CitedResult[], [
    own.at(-1)!,
    ...own.slice(0, -1),
  ]).map(([name, row]) => [name, ...row] as const);
};

test.each([...paired(true), ...paired(false)])(
  'a question that cites %s over a %s: %s',
  (name, basis, how, change) =>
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

        // The deletion comes after the last check, and before the next save.
        const expected = kept ? 'saved' : refusal(name);
        const during = await save('during', source, () => change(opened));
        expect([during, await save('later', source)]).toEqual([
          ...[expected, expected],
        ]);
        expect(Boolean(await offer())).toBe(kept);
        expect(await readersOf(opened, 'earlier')).toEqual(
          kept ? everyReader : [],
        );
        expect(
          await opened.repository.get('visit_question', 'earlier'),
        ).toEqual(stored);
      },
    ),
);
