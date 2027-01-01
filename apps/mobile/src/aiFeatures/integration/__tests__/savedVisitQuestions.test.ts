import { sourcesOpen } from '../testSupport/sourcesOpen';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import {
  loadSavedVisitQuestionState,
  restoreSavedVisitQuestions,
} from '../savedVisitQuestions';
import { referenceOnly } from '../testSupport/personalEvidenceTestSupport';
import {
  evidenceSpan,
  question,
  repositories,
  sourceRecord,
  staleTranscriptArtifacts,
} from '../testSupport/savedVisitQuestionsTestSupport';

test('restores only the active appointment in saved order and registers readable source links', async () => {
  const source = sourceRecord('source-1');
  const { records, sourceReader } = repositories({
    questions: [
      question('question-2', 'appointment-1', 2, ['span-1']),
      question('question-other', 'appointment-2', 1, ['span-other']),
      question('question-1', 'appointment-1', 1, ['span-1']),
    ],
    spans: [evidenceSpan('span-1', 'source-1')],
    sources: [source],
  });
  const registry = new LocalEvidenceReferenceRegistry();

  const restored = await restoreSavedVisitQuestions({
    appointmentId: 'appointment-1',
    records,
    sourceReader,
    registry,
  });

  expect(restored.questions.map(item => item.questionText)).toEqual([
    '질문 question-1',
    '질문 question-2',
  ]);
  expect(restored.questions[0]?.citations).toHaveLength(1);
  expect(restored.questions.map(item => item.identity.id)).toEqual([
    'question-1',
    'question-2',
  ]);
  expect(restored).toMatchObject({ caveats: [], restorationWarning: false });
  expect(restored.restorationNotice).toContain('원본 버전');
  expect(restored.restorationNotice).toContain(
    '공개 웹검색 결과와 출처는 저장되지 않았어요.',
  );
  const citation = restored.questions[0]?.citations[0];
  expect(citation).toBeDefined();
  if (!citation) throw new Error('The saved citation was not restored.');
  expect(citation.sourceId).not.toBe('source-1');
  // Showing the list read no span or source; opening the link reads them.
  expect(records.evidenceSpans.get).not.toHaveBeenCalled();
  expect(sourceReader.querySource).not.toHaveBeenCalled();
  expect(registry.resolve(citation)).toMatchObject({ evidenceId: 'span-1' });
  await expect(
    registry.readSource(citation, new AbortController().signal),
  ).resolves.toMatchObject({ status: 'available' });
  await expect(
    sourcesOpen(
      registry,
      [referenceOnly(citation)],
      new AbortController().signal,
    ),
  ).resolves.toBe(true);
  // Strict reuse needs only the cited span and provenance, not its siblings.
  expect(sourceReader.querySource).not.toHaveBeenCalled();
  await expect(
    registry.readSource(citation, new AbortController().signal, 'saved-source'),
  ).resolves.toMatchObject({ status: 'available' });
  expect(sourceReader.querySource).toHaveBeenCalledWith(
    'source-1',
    expect.objectContaining({ signal: expect.anything() }),
  );
});

test('shows a saved question whose cited span is missing; only the link reports it', async () => {
  const { records, sourceReader } = repositories({
    questions: [question('question-1', 'appointment-1', 1, ['missing-span'])],
    spans: [],
    sources: [],
  });
  const registry = new LocalEvidenceReferenceRegistry();
  const restored = await restoreSavedVisitQuestions({
    appointmentId: 'appointment-1',
    records,
    sourceReader,
    registry,
  });
  const citation = restored.questions[0]!.citations[0]!;
  await expect(
    registry.readSource(citation, new AbortController().signal),
  ).resolves.toMatchObject({ status: 'missing' });
});

test('only a read for new use rejects a question whose transcript was corrected', async () => {
  const stale = staleTranscriptArtifacts().filter(
    artifact => artifact.kind === 'visit_question',
  );
  const { records, sourceReader } = repositories({
    questions: [
      question('question-1', 'appointment-1', 1, ['span-1'], 'transcript-1:r1'),
    ],
    spans: [evidenceSpan('span-1', 'source-1', 'transcript-1:r1')],
    sources: [sourceRecord('source-1')],
    transcriptId: 'transcript-1',
    staleArtifacts: stale,
  });

  const input = {
    appointmentId: 'appointment-1',
    records,
    sourceReader,
    registry: new LocalEvidenceReferenceRegistry(),
  };
  await expect(
    restoreSavedVisitQuestions({ ...input, currentEvidenceOnly: true }),
  ).rejects.toMatchObject({ reason: 'stale_artifact' });
  // The saved text itself never changed, so the person still sees it.
  await expect(restoreSavedVisitQuestions(input)).resolves.toMatchObject({
    questions: [{ questionText: '질문 question-1' }],
  });
});

test('only a read for new use rejects a question whose cited span is stale', async () => {
  const stale = staleTranscriptArtifacts().filter(
    artifact => artifact.kind === 'evidence_span',
  );
  const { records, sourceReader } = repositories({
    questions: [
      question('question-1', 'appointment-1', 1, ['span-1'], 'transcript-1:r1'),
    ],
    spans: [evidenceSpan('span-1', 'source-1', 'transcript-1:r1')],
    sources: [sourceRecord('source-1')],
    transcriptId: 'transcript-1',
    staleArtifacts: stale,
  });

  const input = {
    appointmentId: 'appointment-1',
    records,
    sourceReader,
    registry: new LocalEvidenceReferenceRegistry(),
  };
  await expect(
    restoreSavedVisitQuestions({ ...input, currentEvidenceOnly: true }),
  ).rejects.toMatchObject({ reason: 'stale_artifact' });
  // The saved text itself never changed, so the person still sees it.
  await expect(restoreSavedVisitQuestions(input)).resolves.toMatchObject({
    questions: [{ questionText: '질문 question-1' }],
  });
});

test('restores a transcript-derived question while its citation is current', async () => {
  const { records, sourceReader } = repositories({
    questions: [
      question('question-1', 'appointment-1', 1, ['span-1'], 'transcript-1:r1'),
    ],
    spans: [evidenceSpan('span-1', 'source-1', 'transcript-1:r1')],
    sources: [sourceRecord('source-1')],
    transcriptId: 'transcript-1',
  });
  const registry = new LocalEvidenceReferenceRegistry();
  const restored = await restoreSavedVisitQuestions({
    appointmentId: 'appointment-1',
    records,
    sourceReader,
    registry,
  });
  const citation = restored.questions[0]?.citations[0];
  if (!citation) throw new Error('The saved citation was not restored.');

  await expect(
    sourcesOpen(
      registry,
      [referenceOnly(citation)],
      new AbortController().signal,
    ),
  ).resolves.toBe(true);
  await expect(
    registry.readSource(citation, new AbortController().signal),
  ).resolves.toMatchObject({ status: 'available' });
});

test('invalidates restored citations after a transcript correction', async () => {
  const { records, sourceReader, setCurrentStaleArtifacts } = repositories({
    questions: [
      question('question-1', 'appointment-1', 1, ['span-1'], 'transcript-1:r1'),
    ],
    spans: [evidenceSpan('span-1', 'source-1', 'transcript-1:r1')],
    sources: [sourceRecord('source-1')],
    transcriptId: 'transcript-1',
  });
  const registry = new LocalEvidenceReferenceRegistry();
  const restored = await restoreSavedVisitQuestions({
    appointmentId: 'appointment-1',
    records,
    sourceReader,
    registry,
  });
  const citation = restored.questions[0]?.citations[0];
  if (!citation) throw new Error('The saved citation was not restored.');

  setCurrentStaleArtifacts(staleTranscriptArtifacts());

  await expect(
    sourcesOpen(
      registry,
      [referenceOnly(citation)],
      new AbortController().signal,
    ),
  ).resolves.toBe(false);
  await expect(
    registry.readSource(citation, new AbortController().signal),
  ).resolves.toMatchObject({ status: 'changed' });
  expect(sourceReader.querySource).not.toHaveBeenCalled();
  // The person's own tap opens the source as it is now.
  await expect(
    registry.readSource(citation, new AbortController().signal, 'saved-source'),
  ).resolves.toMatchObject({ status: 'available' });
});

test('shows an appointment-scoped error when a corrected transcript invalidates its question', async () => {
  const { records, sourceReader } = repositories({
    questions: [
      question('question-1', 'appointment-1', 1, ['span-1'], 'transcript-1:r1'),
    ],
    spans: [evidenceSpan('span-1', 'source-1', 'transcript-1:r1')],
    sources: [sourceRecord('source-1')],
    transcriptId: 'transcript-1',
    staleArtifacts: staleTranscriptArtifacts().filter(
      artifact => artifact.kind === 'visit_question',
    ),
  });

  await expect(
    loadSavedVisitQuestionState({
      appointmentId: 'appointment-1',
      records,
      sourceReader,
      registry: new LocalEvidenceReferenceRegistry(),
      currentEvidenceOnly: true,
    }),
  ).resolves.toMatchObject({
    status: 'error',
    appointmentId: 'appointment-1',
    questions: [],
    message: expect.stringContaining('녹취 내용이 수정되어'),
  });
});
