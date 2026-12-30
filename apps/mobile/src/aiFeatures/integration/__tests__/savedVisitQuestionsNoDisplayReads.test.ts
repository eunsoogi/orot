import { sourcesOpen } from '../testSupport/sourcesOpen';
import type { RecordRepository } from '@orot/storage';
import { visitHealthFixture } from '../../../agent/visitQuestions/testSupport/healthContextFixture';
import { createLocalHealthEvidenceRepository } from '../../../healthEvidence/localEvidenceRepository';
import type { HealthContextReader } from '../../../healthEvidence/healthContext/reader';
import { withoutSavedReportChecks } from '../../../storage/testSupport/withoutSavedReportChecks';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import type { AiFeatureLocalData } from '../localData';
import { loadSavedVisitQuestionState } from '../savedVisitQuestions';
import {
  evidenceSpan,
  question,
  repositories,
  sourceRecord,
} from '../testSupport/savedVisitQuestionsTestSupport';

const signal = () => new AbortController().signal;
const never = () => new Promise<never>(() => {});
const fail = () => Promise.reject(new Error('Synthetic source read failure.'));

/** Showing saved Visit Questions reads and interprets no source: every
 * source, period and previous AI read below fails or never settles, and the
 * list still shows on first open and on reopen. Only opening a link reads it. */
test.each(['failing', 'never settling'] as const)(
  'shows saved questions with every source read %s and no saved report check',
  async mode => {
    const read = mode === 'failing' ? fail : never;
    const { records, sourceReader } = repositories({
      questions: [
        question('question-1', 'appointment-1', 1, ['span-1']),
        {
          ...question('question-2', 'appointment-1', 2, []),
          generatedArtifactSources: [
            {
              kind: 'generated_summary',
              type: 'disease_possibilities',
              id: 'summary-1',
              revision: 'summary-revision',
            },
          ],
        },
      ],
      spans: [evidenceSpan('span-1', 'source-1')],
      sources: [sourceRecord('source-1')],
    });
    const spanReads = jest
      .spyOn(records.evidenceSpans, 'get')
      .mockImplementation(read);
    const sourceReads = jest
      .spyOn(records.sourceRecords, 'get')
      .mockImplementation(read);
    const documentReads = jest
      .spyOn(sourceReader, 'querySource')
      .mockImplementation(read);
    const healthReads = jest.fn<
      ReturnType<HealthContextReader>,
      Parameters<HealthContextReader>
    >(read);
    const discovery = jest.fn(read);
    const data = {
      repository: sourceReader,
      summaryArtifactDiscovery: discovery,
      conversationArtifactDiscovery: discovery,
      researchArtifactDiscovery: discovery,
    } as unknown as AiFeatureLocalData;
    const registry = new LocalEvidenceReferenceRegistry();
    const open = () =>
      loadSavedVisitQuestionState({
        appointmentId: 'appointment-1',
        records: records as RecordRepository,
        sourceReader,
        registry,
        readHealthContext: healthReads,
        data,
      });
    const [first, reopened] = await withoutSavedReportChecks(async () => [
      await open(),
      await open(),
    ]);
    for (const shown of [first, reopened]) {
      expect(shown.status).toBe('ready');
      expect(shown.questions.map(item => item.questionText)).toEqual([
        '질문 question-1',
        '질문 question-2',
      ]);
      if (shown.status !== 'ready') return;
      expect(shown.restorationNotice).not.toContain('바뀌');
    }
    for (const reads of [
      spanReads,
      sourceReads,
      documentReads,
      healthReads,
      discovery,
    ])
      expect(reads).not.toHaveBeenCalled();
    if (mode === 'never settling') return;
    // Opening a link reads it then; the injected failure stays on that link.
    const [span] = first.questions[0]!.citations;
    const [generated] = first.questions[1]!.generatedArtifactContext!;
    for (const link of [span!, generated!]) {
      expect((await registry.readSource(link, signal())).status).toBe(
        'unavailable',
      );
      expect(await sourcesOpen(registry, [link], signal())).toBe(false);
    }
    expect(spanReads).toHaveBeenCalled();
    expect(discovery).toHaveBeenCalled();
  },
);

test('shows saved period questions on first open and reopen with a period reader that never settles', async () => {
  const f = await visitHealthFixture();
  try {
    await f.save();
    const read = jest.fn<
      ReturnType<HealthContextReader>,
      Parameters<HealthContextReader>
    >(never);
    const registry = new LocalEvidenceReferenceRegistry();
    const open = () =>
      loadSavedVisitQuestionState({
        appointmentId: f.prepared.appointment.id,
        records: f.records,
        sourceReader: createLocalHealthEvidenceRepository(f.database),
        registry,
        readHealthContext: read,
      });
    const shown = await withoutSavedReportChecks(async () => [
      await open(),
      await open(),
    ]);
    expect(shown.map(result => result.status)).toEqual(['ready', 'ready']);
    expect(shown.map(result => result.questions.length)).toEqual([1, 1]);
    expect(read).not.toHaveBeenCalled();
    const notice = shown[0]!.status === 'ready' && shown[0]!.restorationNotice;
    expect(notice).not.toContain('바뀌');
    // #3142: deleting a row that only falls inside the period keeps the
    // saved question and shows it without a period read.
    await f.records.delete('health_observation', f.observation.id);
    const kept = await open();
    expect(kept.status).toBe('ready');
    expect(kept.questions).toHaveLength(1);
    expect(read).not.toHaveBeenCalled();
  } finally {
    f.close();
  }
});
