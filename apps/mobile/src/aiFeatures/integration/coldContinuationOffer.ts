import type { MultiAgentWorkflowOptions } from '@orot/agent-runtime';
import { isSettingsOnlyExecutionConsent } from '../../agent/execution/settingsOnlyExecutionConsent';
import type { ConversationColdResumeDescriptor } from '../../storage/conversationColdResumeDescriptor';
import { parseStableJson } from './evidenceUtils';
import type { RagConversationServiceDependencies } from './ragConversationServiceDependencies';

type Execution = MultiAgentWorkflowOptions<unknown>['execution'];
/** The approval that `continuationManifest` keeps with the request. */
type SavedApproval = {
  readonly scope: NonNullable<Execution['consentScope']> | null;
  readonly remote: boolean;
};

/** Whether an interrupted request can go to the model it began with now.
 * Sign-in, availability and approval are proved for the selected model only,
 * so another selected model means that the request cannot continue. Nothing is
 * sent here, and the continuation checks all of it again at dispatch. */
export async function coldContinuationReady(
  { manifest }: ConversationColdResumeDescriptor,
  dependencies: Pick<
    RagConversationServiceDependencies,
    'selectedAi' | 'consent'
  >,
  signal: AbortSignal,
): Promise<boolean> {
  try {
    const selected = await dependencies.selectedAi();
    if (
      signal.aborted ||
      selected.provider.id !== manifest.providerId ||
      selected.modelId !== manifest.modelId ||
      selected.recipient !== manifest.recipient
    )
      return false;
    // Only the port that reads saved settings can be asked without a prompt.
    if (!isSettingsOnlyExecutionConsent(dependencies.consent)) return true;
    const saved = parseStableJson(manifest.approvalIdentity) as SavedApproval;
    const approval = await dependencies.consent.authorize({
      operationRunId: manifest.operationRunId,
      providerId: manifest.providerId,
      modelId: manifest.modelId,
      recipient: manifest.recipient,
      remoteProcessing: saved.remote,
      ...(saved.scope ? { consentScope: saved.scope } : {}),
      allowedScope: parseStableJson(
        manifest.scopeIdentity,
      ) as Execution['allowedScope'],
      payload: { messages: [] },
      signal,
    });
    return approval === 'authorized' && !signal.aborted;
  } catch {
    return false;
  }
}
