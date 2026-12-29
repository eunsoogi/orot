import { t } from '../../i18n';
import type { EvidenceReference } from '@orot/agent-runtime';
import type { ConversationVisitQuestionReference } from '../../ragConversation/conversationVisitQuestionReference';
import type { VisitQuestionEvidenceItem } from '../../agent/visitQuestions/taskContract';
import { readVisitQuestionGeneration } from '../../ragConversation/conversationVisitQuestionGeneration';
import type { ConversationArtifact } from '../../storage/conversationArtifactTypes';
import { stableJson } from './evidenceUtils';

/** Replace durable source IDs with source-checked aliases before exposing a restored candidate. */
function rebindConversationVisitCandidates(
  visit: ConversationVisitQuestionReference,
  bySource: ReadonlyMap<string, EvidenceReference>,
) {
  const rebind = ({ content, ...reference }: VisitQuestionEvidenceItem) => {
    const bound = bySource.get(stableJson(reference));
    return bound ? { ...bound, content } : null;
  };
  const candidates = visit.candidates.map(question => {
    const citations = question.citations.map(rebind);
    const generated = question.generatedArtifactContext?.map(rebind);
    if (citations.some(item => !item) || generated?.some(item => !item))
      return null;
    return {
      ...question,
      citations: citations as VisitQuestionEvidenceItem[],
      ...(generated
        ? { generatedArtifactContext: generated as VisitQuestionEvidenceItem[] }
        : {}),
    };
  });
  return candidates.some(item => !item)
    ? null
    : (candidates as NonNullable<(typeof candidates)[number]>[]);
}

/** The visit part of a restored turn: undefined without one, null when a cited
 * source is not available. Unreadable generation data only drops its notes. */
export function restoredVisitQuestions(
  saved: ConversationArtifact,
  bySource: ReadonlyMap<string, EvidenceReference>,
) {
  if (!saved.visitQuestions) return undefined;
  const candidates = rebindConversationVisitCandidates(
    saved.visitQuestions,
    bySource,
  );
  const generation = readVisitQuestionGeneration(saved);
  return (
    candidates && {
      appointmentId: saved.visitQuestions.appointmentId,
      candidates,
      ...(generation ? { generation } : {}),
    }
  );
}

export const selectedVisitView = 'selected_visit_questions';

/** Show only the already rebound original candidates. Never use the editable list or the turn's generic reply. */
export function selectedVisitContent(
  questions: ConversationVisitQuestionReference['candidates'],
) {
  return {
    question: t('aiFeatures.visitQuestions.title'),
    answer: questions
      .map(q => [q.questionText, q.rationale].join('\n'))
      .join('\n\n'),
  };
}
