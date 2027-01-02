import type {
  ExecutionConsentPort,
  OutboundProcessingRequest,
} from '@orot/agent-runtime';
import {
  isSettingsOnlyExecutionConsent,
  markSettingsOnlyExecutionConsent,
} from './settingsOnlyExecutionConsent';

export type ScopeCheckInput = Pick<
  OutboundProcessingRequest,
  | 'operationRunId'
  | 'providerId'
  | 'modelId'
  | 'recipient'
  | 'remoteProcessing'
  | 'consentScope'
  | 'allowedScope'
  | 'signal'
>;
const scopeCheckers = new WeakMap<
  ExecutionConsentPort,
  (request: ScopeCheckInput) => Promise<boolean>
>();

export const setScopeChecker = (
  port: ExecutionConsentPort,
  check: (request: ScopeCheckInput) => Promise<boolean>,
) => scopeCheckers.set(port, check);

/** A port that only narrows `original` answers the same scope check and still
 * can never show a decision UI. */
export function keepSettingsConsent(
  original: ExecutionConsentPort,
  narrowed: ExecutionConsentPort,
) {
  const check = scopeCheckers.get(original);
  if (check) scopeCheckers.set(narrowed, check);
  if (isSettingsOnlyExecutionConsent(original))
    markSettingsOnlyExecutionConsent(narrowed);
  return narrowed;
}

/** Read-only check of whether the saved consent grant covers a given scope
 * without dispatching a request or opening any prompt. For local models,
 * nothing leaves the device so no transfer consent is needed. */
export async function supportsSettingsConsentScope(
  port: ExecutionConsentPort,
  request: ScopeCheckInput,
): Promise<boolean> {
  if (!request.remoteProcessing) return !request.signal.aborted;
  const check = scopeCheckers.get(port);
  return check ? check(request) : false;
}
