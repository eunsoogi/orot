import type { LanguageModelProvider } from '@orot/model-runtime';
import type { AppleGenerationOptions } from '@orot/provider-apple';
import { dailyBridgeAudit } from './dailyBridgeAudit';
import { bindDailyAppleRequest } from './dailyRequestBinding';
import { dailyAppleProtection } from './nativeBridge';

/** Bind only LangChain's checked wire. The SDK checks availability first,
 * then consumes the live protection epoch and the fresh source proof at
 * the last synchronous handoff. Neither token belongs in model content. */
export function openAppleDailyHandoff(
  provider: LanguageModelProvider,
  runId: string,
) {
  const epoch = dailyAppleProtection();
  if (!epoch) return;
  return {
    current: () => dailyAppleProtection() === epoch,
    forRequest(
      current: () => boolean,
      reprove: () => Promise<boolean>,
      analysisContextWindow?: number,
    ): LanguageModelProvider {
      return {
        id: provider.id,
        kind: provider.kind,
        displayName: provider.displayName,
        capabilities: {
          ...provider.capabilities,
          streaming: false,
          structuredOutputStreaming: false,
        },
        generate(wire, options) {
          const guarded = {
            ...options,
            analysisContextWindow,
            nativeHandoffFence: async () => {
              if (!current()) {
                dailyBridgeAudit.authorityLost();
                return;
              }
              if (!(await reprove()) || !current()) return;
              bindDailyAppleRequest(wire, runId, epoch);
              return { current, dispose: () => {} };
            },
          } satisfies AppleGenerationOptions;
          return provider.generate(wire, guarded);
        },
      };
    },
  };
}
