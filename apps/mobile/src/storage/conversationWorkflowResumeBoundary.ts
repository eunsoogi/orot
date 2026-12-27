export interface ConversationResumeBoundary {
  checkpointId: string;
  phase:
    | 'task_response'
    | 'evidence_research'
    | 'revised_response'
    | 'evidence_search'
    | 'local_action';
  pendingOperation: boolean;
  terminal: boolean;
  awaitingAuthorization?: string;
  /** IDs of the saved memories that the request read, when no snapshot names
   * them. Missing while that is unknown. Only the deletion of a memory reads it. */
  readMemories?: readonly string[];
}
/** A prepared external query is resumable only before dispatch, never an in-flight tool. */
export function isSafeConversationResumePhase(value: {
  phase: string;
  awaitingAuthorization?: string;
}) {
  return (
    ['task_response', 'evidence_research', 'revised_response'].includes(
      value.phase,
    ) ||
    (['evidence_search', 'local_action'].includes(value.phase) &&
      /^tool-[1-9]\d*$/u.test(value.awaitingAuthorization ?? ''))
  );
}

/** Corrupt stored metadata cannot become a permissive boundary or crash the eligibility reader. */
export function decodeConversationResumeBoundary(
  value: string,
): ConversationResumeBoundary | undefined {
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as ConversationResumeBoundary)
      : undefined;
  } catch {
    return undefined;
  }
}
