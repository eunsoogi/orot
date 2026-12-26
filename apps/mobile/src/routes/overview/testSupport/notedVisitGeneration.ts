import {
  mealNotice,
  photoNotice,
  undatedDocumentText,
} from '../../../agent/visitQuestions/testSupport/notedVisitQuestionFixture';
import type { VisitQuestionEvidenceItem } from '../../../agent/visitQuestions/taskContract';
import { stableJson } from '../../../aiFeatures/integration/evidenceUtils';
import type { VisitQuestionRouteGeneration } from '../../../aiFeatures/integration/visitQuestionsRouteOperations';

const identity = ({
  content: _text,
  ...reference
}: VisitQuestionEvidenceItem) => stableJson(reference);

/** A finished run with a photo and a meal notice whose questions cite an
 * undated document. The sources and their validation stay those of the run. */
export function withSyntheticNotes(
  result: VisitQuestionRouteGeneration,
): VisitQuestionRouteGeneration {
  if (result.status !== 'ready') return result;
  const originals = new Map<string, VisitQuestionEvidenceItem>();
  return {
    ...result,
    localNotices: [photoNotice, mealNotice],
    questions: result.questions.map(question => ({
      ...question,
      citations: question.citations.map(citation => {
        originals.set(identity(citation), citation);
        return { ...citation, content: undatedDocumentText };
      }),
    })),
    validateSource: (reference, signal) =>
      result.validateSource(
        originals.get(identity(reference)) ?? reference,
        signal,
      ),
  };
}
