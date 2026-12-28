import {
  decodeConversationArtifact,
  serializeConversationArtifact,
} from '../storage/conversationArtifactCodec';
import { storePossibilityConsultedSources } from '../conversationTools/possibilityConsultedSources';
import {
  withoutLiveMemoryAdvice,
  type ConversationRetentionCandidate,
} from './conversationRetention';
import type { ConversationTurnRetentionInput } from './conversationTurnRetentionInput';

/** Bind the answer's first accepted instant to the same protected artifact as its text. */
export function materializeConversationAnswer(
  candidate: ConversationRetentionCandidate,
  input: ConversationTurnRetentionInput,
  answerCreatedAt: string,
  opening: object,
  delivery: object,
) {
  const value = decodeConversationArtifact(
    serializeConversationArtifact({
      ...withoutLiveMemoryAdvice(candidate),
      ...opening,
      ...delivery,
      id: input.turnId,
      sessionId: input.sessionId,
      createdAt: input.createdAt,
      answerCreatedAt,
      status: candidate.status ?? 'complete',
    }),
  );
  if (!value) throw new Error('The conversation output cannot be saved.');
  const consulted = storePossibilityConsultedSources(
    candidate,
    value,
    input.sessionVersion ?? 0,
  );
  return consulted
    ? { ...value, possibilityConsultedSources: consulted }
    : value;
}
