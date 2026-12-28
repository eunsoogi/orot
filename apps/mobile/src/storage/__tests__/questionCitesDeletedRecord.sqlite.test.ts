import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/localAndMemoryStorage';
import { createLocalEvidenceData } from '../../healthEvidence/localEvidenceData';
import { citedRecords } from '../testSupport/recordsForVisitQuestions';
import { withSavedReports } from '../testSupport/savedReportsOverOneRecord';
import {
  answerQuestion,
  everyReader,
  readersOf,
  saveQuestion,
} from '../testSupport/savedVisitQuestion';
import { setupVisitQuestionPeriods } from '../visitQuestionPeriods';

jest.mock('../../agent/execution/consentFingerprint', () => ({
  fingerprintConsentSnapshot: async (value: string) =>
    require('node:crypto').createHash('sha256').update(value).digest('hex'),
}));
jest.mock('../../rag/localE5RagService', () => ({
  createLocalE5RagService: jest.fn(),
}));

test.each(
  Object.entries(citedRecords).flatMap(([name, { closing, harmless }]) => [
    ...Object.entries(closing).map(
      ([how, [change, ...[during, later = during]]]) =>
        [name, how, change, [during, later]] as const,
    ),
    ...Object.entries(harmless).map(
      ([how, change]) => [name, how, change, ['saved', 'saved']] as const,
    ),
  ]),
)('a question that cites %s: %s', (name, how, change, expected) =>
  withSavedReports(
    // The app's setup makes this table before the triggers that use it.
    f => f.db.transaction(setupVisitQuestionPeriods),
    async opened => {
      const { repository, database, data } = opened;
      Object.assign(data, createLocalEvidenceData(database));
      await citedRecords[name]!.store?.(opened);
      const source = await citedRecords[name]!.cite(opened);
      expect(await saveQuestion(opened, { id: 'earlier', source })).toBe(
        'saved',
      );
      await answerQuestion(opened, 'earlier');
      expect(await readersOf(opened, 'earlier')).toEqual(everyReader);
      const stored = await repository.get('visit_question', 'earlier');

      const beforeWrite = () => change(opened);
      const during = await saveQuestion(opened, {
        ...{ id: 'during', source, beforeWrite },
      });
      const later = await saveQuestion(opened, { id: 'later', source });
      expect([during, later]).toEqual(expected);
      expect(await readersOf(opened, 'earlier')).toEqual(
        expected[0] !== 'saved'
          ? []
          : // The memory store refuses an ID that it names itself and that a
            // mark names, whatever the kind.
            everyReader.slice(
              0,
              how === 'another kind marked' && name.includes('history')
                ? -1
                : undefined,
            ),
      );
      expect(await repository.get('visit_question', 'earlier')).toEqual(stored);
    },
  ),
);

/** Such a question names the outside sample of an Apple Health record only. */
test.each(['marked by the first step', 'marked by the second step', 'deleted'])(
  'a question of an earlier build that cites a health record: %s',
  how =>
    withSavedReports(
      async () => {},
      async opened => {
        const { cite, closing } = citedRecords['a health record']!;
        Object.assign(opened.data, createLocalEvidenceData(opened.database));
        const source = await cite(opened);
        await saveQuestion(opened, {
          ...{ id: 'earlier', source, earlierBuild: true },
        });
        const row = await opened.repository.get('visit_question', 'earlier');
        expect(JSON.stringify(row)).not.toContain('"inside"');
        expect(await readersOf(opened, 'earlier')).toHaveLength(4);
        await closing[how]![0](opened);
        // Nothing links the memory to the marked record itself.
        expect(await readersOf(opened, 'earlier')).toEqual(
          how === 'deleted' ? [] : ['the memory of the visit'],
        );
      },
    ),
);
