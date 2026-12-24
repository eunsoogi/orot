import { isSettingsOnlyExecutionConsent } from '../../agent/execution/settingsOnlyExecutionConsent';
import type { ConversationColdResumeDescriptor } from '../../storage/conversationColdResumeDescriptor';
import type { continuationInput } from '../../storage/conversationWorkflowContinuationIdentity';
import type { RagConversationServiceDependencies } from './ragConversationServiceDependencies';

type SavedInput = Pick<Parameters<typeof continuationInput>[0], 'execution'>;

/** Whether an interrupted request can go to the model it began with now.
 * Sign-in, availability and approval are proved for the selected model only,
 * so another selected model means that the request cannot continue. Nothing is
 * sent here, and the continuation checks all of it again at dispatch. */
export async function coldContinuationReady(
  { manifest, exactInput }: ConversationColdResumeDescriptor,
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
    const { execution } = JSON.parse(exactInput) as SavedInput;
    const approval = await dependencies.consent.authorize({
      operationRunId: execution.operationRunId,
      providerId: execution.providerId,
      modelId: execution.modelId,
      recipient: execution.recipient,
      remoteProcessing: execution.remoteProcessing,
      consentScope: execution.consentScope,
      allowedScope: execution.allowedScope,
      payload: { messages: [] },
      signal,
    });
    return approval === 'authorized' && !signal.aborted;
  } catch {
    return false;
  }
}
