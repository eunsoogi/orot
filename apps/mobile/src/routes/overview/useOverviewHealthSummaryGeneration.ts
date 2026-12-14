import { t } from '../../i18n';
import { getRagConversationFailureCopy } from '../../ragConversation/copy';
import { useRetireReportActionOnUnmount } from './startupCanonicalReportPresentation';
import { useMemo, useRef, useState } from 'react';
import { useOverviewWidgetActionProgress } from './useOverviewWidgetActionProgress';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServices';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import type { ConversationSession } from '../../ragConversation/conversationSessionTypes';
import { sendExplicitHealthSummaryQuickPrompt } from '../../ragConversation/entryIntentSender';
import {
  canSelectConversationChoice,
  overviewChoiceOptions,
  selectConversationChoice,
} from '../../ragConversation/selectConversationChoice';
import { overviewWidgetBlocked } from './overviewWidgetBlocked';

/** Keep the existing single-tap generation owner separate from retained body reads. */
export function useOverviewHealthSummaryGeneration({
  current,
  actionsCurrent,
  canPresentAction,
  store,
  session,
  activeId,
  key,
  send,
}: {
  current: () => boolean;
  actionsCurrent?: () => boolean;
  canPresentAction: () => boolean;
  store: ConversationSessions;
  session?: ConversationSession;
  activeId: number;
  key: string;
  send: AiFeatureServices['sendRagMessage'];
}) {
  // Store replacement can reuse the same session ordinal and selection key.
  // Keep feedback and pending probes bound to this admission only.
  const owner = useMemo(() => ({ store, key }), [store, key]);
  const [notice, setNotice] = useState<{ owner: object; message: string }>();
  const start = useRef<Promise<unknown> | undefined>(undefined);
  useRetireReportActionOnUnmount(start, owner);
  const { busy, observe, isRunning } = useOverviewWidgetActionProgress(
    store,
    activeId,
    'health-summary',
  );
  const canAct = () => current() && actionsCurrent?.() !== false;
  const disabled =
    busy ||
    !current() ||
    !canPresentAction() ||
    !session ||
    !canSelectConversationChoice(store, session, overviewChoiceOptions);
  const create = async () => {
    if (disabled || isRunning() || !canAct()) return;
    // Keep one in-flight action for this exact mounted session.
    setNotice(undefined);
    let failure: string | undefined;
    let checkingAccess = true;
    // Returning to a previous session must not revive its superseded probe.
    const ownsOperation = (): boolean =>
      start.current === operation && canAct();
    const operation: Promise<void> = (async () => {
      // This check belongs to the explicit generation action, never to the
      // mounted report body or to returning to it.
      const native = conversationExecutionNative();
      const available = await native?.protectedDataAvailable();
      if (!ownsOperation()) return;
      if (!available) {
        setNotice({ owner, message: t('overview.widget.summary.access') });
        return;
      }
      checkingAccess = false;

      if (
        !selectConversationChoice(
          store,
          'health-summary',
          ownsOperation,
          overviewChoiceOptions,
        )
      )
        return;
      const selected = store
        .getSnapshot()
        .sessions.find(row => row.id === activeId);
      if (!selected?.entryPrompt || !ownsOperation()) return;
      await sendExplicitHealthSummaryQuickPrompt(
        store,
        selected.id,
        selected.entryPrompt,
        async (...args) => {
          // The session consumes send exceptions. Retain only this attempt's
          // outcome, published below after the ownership check.
          let result;
          try {
            result = await send(...args);
          } catch (error) {
            failure = t('overview.widget.summary.incomplete');
            throw error;
          }
          if (result.status === 'failure') {
            failure =
              result.kind === 'validation_failed'
                ? t('overview.widget.summary.validation')
                : result.kind === 'provider_unavailable'
                  ? t('overview.widget.summary.provider')
                  : getRagConversationFailureCopy(result.kind);
          } else if (result.status !== 'answer') {
            failure = t(
              result.status === 'no_evidence'
                ? 'ragConversation.noEvidence'
                : result.status === 'insufficient'
                  ? 'ragConversation.insufficient'
                  : 'overview.widget.summary.incomplete',
            );
          }
          return result;
        },
        ownsOperation,
      );
      // The new turn changes the selection on success. Reading the old
      // archive on failure can mask the actual cause and drop a valid card.
      if (ownsOperation() && failure) setNotice({ owner, message: failure });
    })();
    start.current = operation;
    observe(activeId, operation);
    try {
      await operation;
    } catch {
      if (ownsOperation())
        setNotice({
          owner,
          message: t(
            checkingAccess
              ? 'overview.widget.summary.access'
              : 'overview.widget.summary.incomplete',
          ),
        });
    } finally {
      if (start.current === operation) start.current = undefined;
    }
  };
  const blocked = disabled
    ? overviewWidgetBlocked(store, session, canAct)
    : undefined;
  return {
    canAct,
    disabled,
    blocked,
    create,
    busy,
    notice: notice?.owner === owner ? notice.message : undefined,
  };
}
