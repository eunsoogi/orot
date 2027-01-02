/** Protected request identity; compound policies retain their full canonical JSON. */
export interface ConversationResumeManifest {
  requestId: string;
  sessionId: string;
  sessionVersion: number;
  operationRunId: string;
  threadId: string;
  providerId: string;
  modelId: string;
  recipient: string;
  inputIdentity: string;
  contextIdentity: string;
  scopeIdentity: string;
  approvalIdentity: string;
  budgetIdentity: string;
  workflowVersion: string;
}

/** Reject unsafe or incomplete identities before registering a durable owner. */
export function assertConversationResumeManifest(
  m: ConversationResumeManifest,
) {
  if (
    !Number.isSafeInteger(m.sessionVersion) ||
    m.sessionVersion < 0 ||
    [
      'requestId',
      'sessionId',
      'operationRunId',
      'threadId',
      'providerId',
      'modelId',
      'recipient',
      'inputIdentity',
      'contextIdentity',
      'scopeIdentity',
      'approvalIdentity',
      'budgetIdentity',
      'workflowVersion',
    ].some(key => {
      const value = m[key as keyof ConversationResumeManifest];
      return (
        typeof value !== 'string' ||
        !value.trim() ||
        (!['scopeIdentity', 'approvalIdentity', 'budgetIdentity'].includes(
          key,
        ) &&
          value.length > 2000)
      );
    })
  )
    throw new Error('Invalid resume manifest.');
}
