import type { LanguageModelResponse } from '@orot/model-runtime';
import type { RuntimeContext } from './runtimeContext';
import { consumedResponseGrant } from './workflowResultPublication';

export interface NativeLocalReadAuthority {
  readonly callId: string;
  readonly signal: AbortSignal;
  current(): boolean;
  dispose(): void;
}
export const requiresNativeLocalReadAuthority = <T>(c: RuntimeContext<T>) =>
  c.options.execution.remoteProcessing && c.options.requireLiveNativeLocalReadConsent === true;
export function bindNativeLocalReadAuthority<T>(
  c: RuntimeContext<T>,
  response: LanguageModelResponse,
  callId: string,
): boolean {
  if (!requiresNativeLocalReadAuthority(c)) return true;
  const grant = consumedResponseGrant(c, response);
  if (!grant?.isCurrent() || c.signal.aborted) return false;
  const child = new AbortController();
  let invalidated = false;
  const revoke = () => {
    invalidated = true;
    child.abort();
  };
  const release = grant.subscribeInvalidation(revoke);
  const dispose = () => {
    c.signal.removeEventListener('abort', onAbort);
    release();
    child.abort();
  };
  const onAbort = () => {
    revoke();
    dispose();
  };
  const current = () => {
    if (!invalidated && !c.signal.aborted && grant.isCurrent()) return true;
    revoke();
    return false;
  };
  c.signal.addEventListener('abort', onAbort, { once: true });
  if (!current()) {
    dispose();
    return false;
  }
  c.nativeLocalReadAuthority?.dispose();
  c.nativeLocalReadAuthority = { callId, signal: child.signal, current, dispose };
  return true;
}
