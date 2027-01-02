import type {
  EvidenceBatch,
  ExecutionConsentPort,
  MultiAgentWorkflowOptions,
} from '@orot/agent-runtime';
import { settingsPermissionWitness } from '../../agent/execution/settingsConsentAuthorization';
import { isSettingsOnlyExecutionConsent } from '../../agent/execution/settingsOnlyExecutionConsent';
import { ReadRecordDeletedError } from '../../storage/conversationWaitingReads';

type AfterConsent = Pick<
  MultiAgentWorkflowOptions<unknown>,
  'confirmAfterConsent'
>;

/** A consent covers what exists when it is given. So a request is not sent when
 * something that it read was deleted before the person consented. Edits,
 * additions and deletions of anything else change nothing. Settings answer
 * without a question, and then the answer never stops and goes on with what it
 * read. */
export function refuseDeletedReads(
  consent: ExecutionConsentPort,
  readsDeleted: (
    evidence: EvidenceBatch,
    signal: AbortSignal,
  ) => Promise<boolean>,
): AfterConsent {
  if (isSettingsOnlyExecutionConsent(consent)) return {};
  return {
    async confirmAfterConsent(evidence, signal, approved) {
      if (approved && settingsPermissionWitness(approved)) return;
      if (await readsDeleted(evidence, signal))
        throw new ReadRecordDeletedError();
    },
  };
}

/** Let the retained owner erase its private input before the graph publishes
 * the refusal. This also runs if that graph is interrupted while it unwinds. */
export function retireDeletedConsent(
  { confirmAfterConsent }: AfterConsent,
  retire?: () => Promise<void>,
): AfterConsent {
  if (!confirmAfterConsent || !retire) return {};
  return {
    async confirmAfterConsent(...args) {
      try {
        await confirmAfterConsent(...args);
      } catch (error) {
        if (error instanceof ReadRecordDeletedError) await retire();
        throw error;
      }
    },
  };
}
