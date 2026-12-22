import {
  providerFailure,
  type LanguageModelExecutionOptions,
  type LanguageModelProvider,
  type LanguageModelRequest,
} from '@orot/model-runtime';
import type { AppleGenerationOptions } from '@orot/provider-apple';
import {
  bindDailyAppleRequest,
  isDailyAppleRequest,
} from './dailyRequestBinding';
import { dailyAppleProtection } from './nativeBridge';

const retired = () =>
  providerFailure({
    code: 'provider_unavailable',
    message: 'The selected Daily request is no longer current.',
    retryable: false,
  });

/** Bind only LangChain's checked wire, after availability at the last native handoff. */
export function openAppleDailyHandoff(
  provider: LanguageModelProvider,
  runId: string,
) {
  const epoch = dailyAppleProtection();
  if (!epoch) return;
  const currentEpoch = () => dailyAppleProtection() === epoch;
  const fence =
    (
      wire: LanguageModelRequest,
      options: LanguageModelExecutionOptions | undefined,
      current: () => boolean,
      reprove: () => Promise<boolean>,
    ): NonNullable<AppleGenerationOptions['nativeHandoffFence']> =>
    async () => {
      const live = () =>
        currentEpoch() && current() && options?.signal?.aborted !== true;
      if (!live()) return;
      const acquire = options?.nativeHandoffFence;
      const prior = await acquire?.();
      let forwarded = false;
      const currentWithPrior = () => live() && (!prior || prior.current());
      try {
        if (
          (acquire && !prior) ||
          !currentWithPrior() ||
          !(await reprove()) ||
          !currentWithPrior() ||
          isDailyAppleRequest(wire)
        )
          return;
        bindDailyAppleRequest(wire, runId, epoch);
        forwarded = true;
        return { current: currentWithPrior, dispose: () => prior?.dispose() };
      } finally {
        if (!forwarded) prior?.dispose();
      }
    };
  return {
    current: currentEpoch,
    /** Dispatch remains with the graph; Apple callback ownership uses one signal across calls. */
    forWorkflow(
      current: () => boolean,
      reprove: (signal: AbortSignal) => Promise<boolean>,
      owner: AbortController,
    ): LanguageModelProvider {
      let parent: AbortSignal | undefined;
      return {
        id: provider.id,
        kind: provider.kind,
        displayName: provider.displayName,
        // Native report admission compares the original capability object by identity.
        capabilities: provider.capabilities,
        async generate(wire, options) {
          const signal = options?.signal;
          if (
            !signal ||
            signal.aborted ||
            !currentEpoch() ||
            !current() ||
            owner.signal.aborted ||
            (parent && parent !== signal)
          )
            return retired();
          if (!parent) {
            parent = signal;
            const abort = () => owner.abort();
            signal.addEventListener('abort', abort, { once: true });
            owner.signal.addEventListener(
              'abort',
              () => signal.removeEventListener('abort', abort),
              { once: true },
            );
            if (signal.aborted) abort();
          }
          const owns = () =>
            !signal.aborted &&
            !owner.signal.aborted &&
            currentEpoch() &&
            current();
          if (!owns()) return retired();
          const stamp = JSON.stringify(wire);
          const response = await provider.generate(wire, {
            ...options,
            signal: owner.signal,
            nativeHandoffFence: fence(
              wire,
              options,
              () => owns() && JSON.stringify(wire) === stamp,
              () => reprove(owner.signal),
            ),
          });
          return owns() ? response : retired();
        },
      };
    },
  };
}
