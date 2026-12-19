import type {
  LanguageModelExecutionOptions,
  LanguageModelProvider,
} from '@orot/model-runtime';
import type { ConversationTemplateOwner } from '../../ragConversation/conversationTemplateOwner';
import { onceAncillaryRetirement } from './observePreparedMainHandoff';

/** The prepared preview is foreground-owned, unlike the independent final answer.
 * Retire it on published transitions and reprove its live owner after adapter awaits. */
export function guardPreparedOpeningOwner(
  provider: LanguageModelProvider,
  owner: Pick<ConversationTemplateOwner, 'current' | 'recheck' | 'watch'>,
  controller: AbortController,
) {
  const dispose = onceAncillaryRetirement(
    owner.watch(() => controller.abort()),
  );
  const bind = (
    options: LanguageModelExecutionOptions | undefined,
  ): LanguageModelExecutionOptions => {
    const current = () =>
      !controller.signal.aborted &&
      !options?.signal?.aborted &&
      owner.current();
    return {
      ...options,
      async nativeHandoffFence() {
        if (!current()) return;
        // A caller's existing fence is still required; it cannot lend this owner.
        const prior = options?.nativeHandoffFence;
        const witness = await prior?.();
        if (prior && !witness) return;
        const disposeWitness = onceAncillaryRetirement(() =>
          witness?.dispose(),
        );
        let handedOff = false;
        try {
          if (
            !current() ||
            !(await owner.recheck(controller.signal)) ||
            !current()
          )
            return;
          handedOff = true;
          return {
            current: () => current() && (witness?.current() ?? true),
            dispose: disposeWitness,
          };
        } finally {
          if (!handedOff) disposeWitness();
        }
      },
    };
  };
  return {
    provider: {
      ...provider,
      generate: (request, options) => provider.generate(request, bind(options)),
      ...(provider.stream
        ? {
            stream: (request, options) =>
              provider.stream!(request, bind(options)),
          }
        : {}),
    } satisfies LanguageModelProvider,
    dispose,
  };
}
