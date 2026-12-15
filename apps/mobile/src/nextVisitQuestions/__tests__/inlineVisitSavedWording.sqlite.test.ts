import { localEvidenceFingerprint } from '../../agent/visitQuestions/evidence';
import { visitHealthFixture } from '../../agent/visitQuestions/testSupport/healthContextFixture';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { loadSavedVisitQuestionState } from '../../aiFeatures/integration/savedVisitQuestions';
import { createLocalHealthEvidenceRepository } from '../../healthEvidence/localEvidenceRepository';
import { generateInlineVisitReview } from '../inlineVisitGeneration';
import {
  inlineReviewSelection,
  inlineReviewToggle,
} from '../inlineVisitReview';

test('identical wording in a fresh review does not inherit saved question identity or selection', async () => {
  const fixture = await visitHealthFixture();
  try {
    await fixture.save();
    const savedRows = await fixture.records.list('visit_question');
    expect(savedRows).toHaveLength(1);

    const { questionText, priority, citations } = fixture.question;
    const candidateRationale = '새로 생성한 합성 근거입니다.';
    const generate = jest.fn(async () => ({
      status: 'ready' as const,
      questions: [
        { questionText, rationale: candidateRationale, priority, citations },
      ],
      caveats: [],
    }));
    const candidateId = 'fresh-candidate';
    const result = await generateInlineVisitReview({
      ownerKey: 'explicit-generation',
      appointmentId: fixture.prepared.appointment.id,
      loadSaved: appointmentId =>
        loadSavedVisitQuestionState({
          appointmentId,
          records: fixture.records,
          sourceReader: createLocalHealthEvidenceRepository(fixture.database),
          readHealthContext: fixture.read,
          registry: new LocalEvidenceReferenceRegistry(),
        }),
      generate,
      isCurrentOwner: () => true,
      signal: new AbortController().signal,
      createId: () => candidateId,
    });

    expect(generate).toHaveBeenCalledTimes(1);
    if (result.status !== 'ready') throw new Error('Expected a fresh review.');
    const { review } = result;
    const savedRow = savedRows[0]!;
    const savedId = savedRow.id;
    const savedRevision = localEvidenceFingerprint(savedRow);
    expect(review.items).toMatchObject([
      {
        origin: 'saved',
        selected: true,
        question: {
          identity: { id: savedId, expectedRevision: savedRevision },
          questionText,
          rationale: fixture.question.rationale,
        },
      },
      {
        origin: 'candidate',
        selected: false,
        question: {
          identity: { id: candidateId },
          questionText,
          rationale: candidateRationale,
        },
      },
    ]);
    expect(review.items[1]?.question.identity).toEqual({ id: candidateId });
    expect(review.generationMetadata?.questionIds).toEqual([candidateId]);
    expect(review.expectedSavedQuestions).toEqual([
      { id: savedId, revision: savedRevision },
    ]);
    expect(
      inlineReviewSelection(review)?.questions.map(
        question => question.identity?.id,
      ),
    ).toEqual([savedId]);

    // Selecting the candidate is independent, but the reviewed list cannot save duplicate wording.
    const bothSelected = inlineReviewToggle(review, candidateId);
    expect(bothSelected.items.map(item => item.selected)).toEqual([true, true]);
    expect(inlineReviewSelection(bothSelected)).toBeNull();
    const onlyCandidate = inlineReviewSelection(
      inlineReviewToggle(bothSelected, savedId),
    );
    expect(
      onlyCandidate?.questions.map(question => question.identity?.id),
    ).toEqual([candidateId]);
    expect(onlyCandidate?.expectedSavedQuestions).toEqual(
      review.expectedSavedQuestions,
    );
    expect(await fixture.records.list('visit_question')).toEqual(savedRows);
  } finally {
    fixture.close();
  }
});
