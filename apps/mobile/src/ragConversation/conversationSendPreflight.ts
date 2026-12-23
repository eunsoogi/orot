import type { WarmConversationPreparation } from './conversationWarmAdmission';
import type { PlainHistoryPlan } from './plainConversationSendContext';
import { observeConversationPreflight } from '../providers/conversationPreflightDiagnostic';
import { t } from '../i18n';
import type { ConversationSession } from './conversationSessionTypes';

/** Only explicit sends retry recoverable reads. A different owner or Stop is not an error. */
export function prepareConversationSend(input: {
  select: (
    id: number,
    signal?: AbortSignal,
    allowWarm?: boolean,
    report?: boolean,
  ) => Promise<boolean | WarmConversationPreparation>;
  context: (
    id: number,
    signal: AbortSignal,
  ) => Promise<boolean | PlainHistoryPlan>;
  protectedPromptHistory?: boolean;
  find: (id: number) => ConversationSession | undefined;
  current: (id: number) => boolean;
}) {
  return async (
    id: number,
    signal: AbortSignal,
    allowWarm = false,
    report = false,
  ): Promise<boolean | PlainHistoryPlan | WarmConversationPreparation> => {
    const selection: { warm?: WarmConversationPreparation } = {};
    const selected = await observeConversationPreflight(
      'model',
      async () => {
        const result = await input.select(id, signal, allowWarm, report);
        if (typeof result === 'object') selection.warm = result;
        return Boolean(result);
      },
      signal,
    );
    if (signal.aborted || !input.current(id)) return false;
    if (!selected) {
      if (input.find(id)?.modelSelectionFailed)
        throw new Error(t('ragConversation.preflight.failed'));
      return false;
    }
    let prepared: boolean | PlainHistoryPlan = false;
    const ready = await observeConversationPreflight(
      'history',
      async () => {
        if (input.protectedPromptHistory) {
          const session = input.find(id);
          return (prepared = Boolean(
            session &&
            !signal.aborted &&
            !session.quarantined &&
            !session.leaseRefreshRequired,
          ));
        }
        return Boolean((prepared = await input.context(id, signal)));
      },
      signal,
    );
    if (signal.aborted || !input.current(id)) return false;
    if (!ready) throw new Error(t('ragConversation.preflight.failed'));
    return selection.warm ?? prepared;
  };
}

export type ConversationDispatchPreflight = ReturnType<
  typeof prepareConversationSend
>;
