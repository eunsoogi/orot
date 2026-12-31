import type { EvidenceReference } from '@orot/agent-runtime';
import { parseConversationLocator } from '../../agent/visitQuestions/conversationEvidence';
import type { VisitQuestionEvidenceItem } from '../../agent/visitQuestions/taskContract';
import type { AnswerReads } from './answerReads';
import type { RetainedMaterial } from './retainedMaterial';
import { parseVisitPhotoCitationId } from './visitConversationArtifactSource';
import { generatedArtifactSource } from './visitQuestionsRouteEvidence';

type Records = AnswerReads['records'];

/** The visit and the stored records and periods behind the evidence that a
 * request for visit questions holds. */
export function visitQuestionReads(input: {
  readonly appointmentId: string;
  readonly items: readonly VisitQuestionEvidenceItem[];
  readonly retainedSource: (
    item: VisitQuestionEvidenceItem,
  ) => RetainedMaterial | undefined;
  readonly resolveSource?: (
    reference: EvidenceReference,
  ) => EvidenceReference | undefined;
}): AnswerReads {
  const read = input.items.map((item): Partial<AnswerReads> => {
    if (item.sourceKind === 'generated_artifact') {
      const { kind, id } = generatedArtifactSource({
        ...item,
        ...input.resolveSource?.(item),
      });
      return { records: [[kind, id]] };
    }
    const conversation = parseConversationLocator(item.locator);
    if (conversation) return { records: conversationRecord(conversation) };
    const retained = input.retainedSource(item);
    if (!retained || 'incompleteLineage' in retained) return {};
    return 'period' in retained
      ? { periods: [retained.period] }
      : { records: retained.records.map(({ kind, id }) => [kind, id]) };
  });
  return {
    records: [
      ['appointment', input.appointmentId],
      ...read.flatMap(({ records = [] }) => records),
    ],
    periods: read.flatMap(({ periods = [] }) => periods),
  };
}

function conversationRecord({
  kind,
  id,
}: NonNullable<ReturnType<typeof parseConversationLocator>>): Records {
  if (kind === 'meal_record') return [['visit_meal_record', id]];
  const photo = parseVisitPhotoCitationId(id);
  return photo ? [['visit_conversation_photo', photo.replyId]] : [];
}
