import '../../../test-support/mocks/conversationExecution';
import {
  evidenceSpan,
  question,
  sourceRecord,
} from '../../aiFeatures/integration/testSupport/savedVisitQuestionsTestSupport';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import {
  createVisitQuestionRecordRepository,
  readVisitQuestionRevision,
} from '@orot/storage';
import {
  appointment,
  now,
} from '../../agent/visitQuestions/testSupport/persistenceFixtures';
import { withSavedReports } from '../testSupport/savedReportsOverOneRecord';
import {
  expectClosed,
  expectShown,
  saveResearch,
} from '../testSupport/savedResearchOverOneRecord';

type Fixture = Parameters<Parameters<typeof withSavedReports>[0]>[0];
const sourceId = 'synthetic-cited-document';
// An older answer is checked against its own source list instead of these edges.
const conversations = ['typed', 'visit'];
const summaries = ['standalone-possibility', 'health-summary'];

/** A reviewed question over one document, and the person's answer to it. */
async function saveList(f: Fixture) {
  await f.repository.sourceRecords.create({
    ...sourceRecord(sourceId),
    contentHash: 'sha256:' + 'd'.repeat(64),
  });
  await f.repository.evidenceSpans.create({
    ...evidenceSpan('cited-span', sourceId),
    locator: { kind: 'text_range', startOffset: 0, endOffset: 15 },
  });
  await f.repository.put(
    'visit_question',
    question('reviewed-question', appointment.id, 1, ['cited-span']),
  );
  const answer = await createVisitQuestionRecordRepository(f.db, {
    clock: () => now,
  }).saveManual({
    appointmentId: appointment.id,
    questionId: 'reviewed-question',
    expectedQuestionRevision: (await readVisitQuestionRevision(
      f.db,
      'reviewed-question',
    ))!,
    answer: 'Synthetic answer',
  });
  return {
    visit_question: 'reviewed-question',
    visit_question_record: answer.id,
  };
}

test.each(['visit_question', 'visit_question_record'] as const)(
  'a saved report that cites a kept %s stays on display and is closed to new use',
  kind =>
    withSavedReports(
      async f => {
        const id = (await saveList(f))[kind];
        for (const report of conversations)
          await f.db.execute(
            'INSERT INTO conversation_artifact_sources VALUES (?, ?, ?)',
            [report, kind, id],
          );
        for (const report of summaries)
          await f.db.execute(
            'INSERT INTO symptom_summary_sources VALUES (?, ?, ?)',
            [report, kind, id],
          );
        await f.repository.sourceRecords.delete(sourceId);
        expect(await f.repository.get(kind, id)).not.toBeNull();
      },
      async opened => {
        for (const id of summaries)
          expect(await opened.records(id)).toContain(
            id === 'health-summary' ? '심박수 128' : 'Saved possibility text',
          );
        const { signal } = new AbortController();
        const found = await opened.data.summaryArtifactDiscovery!(
          new LocalEvidenceReferenceRegistry(),
        );
        for (const id of summaries)
          expect(await found.read(id, signal)).toBeNull();
        expect(
          await found.search({ query: '', limit: 20, signal }),
        ).toMatchObject({ items: [] });
        for (const id of conversations)
          expect(await opened.storage.read(id).catch(() => null)).toBeNull();
      },
    ),
);

test.each(['visit_question', 'visit_question_record'] as const)(
  'research that cites a kept %s stays on display and is closed to new use',
  kind =>
    withSavedReports(
      async f => {
        const id = (await saveList(f))[kind];
        await saveResearch(f);
        await f.db.execute(
          'INSERT INTO research_artifact_sources VALUES (1, ?, ?)',
          [kind, id],
        );
        await f.repository.sourceRecords.delete(sourceId);
      },
      async opened => {
        await expectShown(opened);
        await expectClosed(opened);
      },
    ),
);

test('a summary that was running when the document went is not saved over the kept question', () =>
  withSavedReports(
    async f => {
      await saveList(f);
      const stored = await f.repository.get(
        'visit_question',
        'reviewed-question',
      );
      const revision = fingerprint(stored);
      const reference = {
        ...f.personal.reference,
        sourceId: 'reviewed-question',
        evidenceId: 'reviewed-question',
        sourceRevision: revision,
        evidenceRevision: revision,
      };
      const running = (id: string) =>
        f.summaryStorage.append({
          ...f.saved,
          id,
          sources: [
            ...f.saved.sources,
            {
              reference,
              records: [
                { kind: 'visit_question', id: 'reviewed-question', revision },
              ],
            },
          ],
        });
      await running('before-deletion');
      await f.repository.sourceRecords.delete(sourceId);
      await expect(running('after-deletion')).rejects.toThrow(
        'A cited source was removed before saving.',
      );
    },
    async opened => {
      expect(await opened.records('after-deletion')).toBe('not listed');
    },
  ));
