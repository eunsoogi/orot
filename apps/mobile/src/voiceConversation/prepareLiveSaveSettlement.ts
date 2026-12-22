import type { LiveToolCall } from '@orot/agent-runtime';
import type { LiveCommonConversationPort } from './liveCommonConversationRun';
import {
  liveOutsideConsentResult,
  type liveCommonCatalog,
} from './liveConversationReadCatalog';
import { liveSaveResult, type LiveSaveOutcome } from './liveSaveCatalog';
import type { nativeLiveCommonConversation } from './nativeLiveCommonConversation';

type Native = NonNullable<ReturnType<typeof nativeLiveCommonConversation>>;

/** Return only what happened to a save, or that a read is outside the call's
 * consent. No record or original is read here, so nothing but the call itself
 * has to stay owned until native sends it. */
export async function prepareLiveSaveSettlement(input: {
  readonly call?: LiveToolCall;
  readonly result: Readonly<{
    call: Pick<LiveToolCall, 'challengeId' | 'toolCallId'>;
  }> &
    (
      | Readonly<{ status: 'stored_save'; outcome: LiveSaveOutcome }>
      | Readonly<{ status: 'outside_consent' }>
    );
  readonly signal: AbortSignal;
  readonly native: Pick<Native, 'claim' | 'settle'>;
  readonly owns: (call: LiveToolCall) => boolean;
  readonly catalog: Pick<ReturnType<typeof liveCommonCatalog>, 'acceptsResult'>;
}): ReturnType<LiveCommonConversationPort['prepareSettlement']> {
  const { call, result, signal, native, owns, catalog } = input;
  if (
    !call ||
    result.call.challengeId !== call.challengeId ||
    result.call.toolCallId !== call.toolCallId
  )
    return;
  const bytes =
    result.status === 'outside_consent'
      ? liveOutsideConsentResult(call.name)
      : liveSaveResult(call.name, result.outcome);
  const remoteCurrent = () => !signal.aborted && owns(call);
  if (!catalog.acceptsResult(call.name, bytes) || !remoteCurrent()) return;
  return {
    remoteCurrent,
    async settle(current) {
      if (!remoteCurrent() || !current()) return;
      const release = native.claim(call, bytes, () => () => {});
      if (!release) return;
      signal.addEventListener('abort', release, { once: true });
      try {
        return remoteCurrent() && (await native.settle(call, bytes));
      } finally {
        signal.removeEventListener('abort', release);
        if (!signal.aborted) release();
      }
    },
  };
}
