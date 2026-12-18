import { AppState } from 'react-native';
import { captureDailyReportMemoryTap } from '../storage/dailyReportMemoryTap';
import type { ConversationSessions } from './conversationSessions';
import type { ConversationScreenProps } from './ConversationScreenProps';
import {
  canSelectConversationChoice,
  type ConversationChoiceOptions,
} from './selectConversationChoice';
import { setConversationEntryForSession } from './useConversationEntryIntent';
import { entryIntentSender } from './entryIntentSender';
import { todayIdentity } from '../aiFeatures/integration/dailyReportTodayIdentity';
import { t } from '../i18n';
import type { DailyReportIdentity } from '@orot/domain';
import type { DailyReportRegeneration } from '../aiFeatures/integration/conversationIntent';

/** A live report choice submits one owned turn, using the same transcript, consent and cancellation. */
function prepareConversationReportTurn(
  store: ConversationSessions,
  isCurrent: () => boolean,
  sender: ConversationScreenProps['onSend'],
  notificationIdentity?: DailyReportIdentity,
  origin?: 'direct-user-tap',
  options?: ConversationChoiceOptions,
  regenerate?: DailyReportRegeneration,
) {
  if (!isCurrent()) return;
  const snapshot = store.getSnapshot();
  const session = snapshot.sessions.find(item => item.id === snapshot.activeId);
  if (!session || !canSelectConversationChoice(store, session, options)) return;
  const today = todayIdentity();
  if (notificationIdentity && notificationIdentity.key !== today?.key) return;
  if (
    regenerate &&
    (origin !== 'direct-user-tap' ||
      notificationIdentity ||
      regenerate.context.identity.key !== today?.key)
  )
    return;
  const reportRequest = notificationIdentity ?? today;
  if (!reportRequest) {
    store.setError(session.id, t('dailyReport.entryError'));
    return;
  }
  setConversationEntryForSession(store, session.id, {
    intent: 'daily-report',
    entryKey: `conversation-report:${session.id}`,
    reportRequest,
  });
  const tap =
    notificationIdentity || !origin || AppState.currentState !== 'active'
      ? undefined
      : captureDailyReportMemoryTap();
  const regeneration = regenerate && {
    identity: regenerate.context.identity,
    runId: regenerate.runId,
    revision: regenerate.revision,
  };
  // Freeze the demonstrated head in the live sender only; the session entry
  // never lends this action to a restored report, manual prompt, or reminder.
  const send: ConversationScreenProps['onSend'] = regeneration
    ? (question, history, signal, observer, context) =>
        context?.intent === 'daily-report' &&
        context.directDailyReportRequest === true &&
        context.reportRequest?.key === regeneration.identity.key
          ? sender(question, history, signal, observer, {
              ...context,
              regenerateDailyReport: regeneration,
            })
          : Promise.resolve({ status: 'failure', kind: 'cancelled' })
    : sender;
  return {
    sessionId: session.id,
    prompt: t('dailyReport.title'),
    sender: entryIntentSender(
      store,
      session.id,
      send,
      'shortcut',
      notificationIdentity ? undefined : origin,
      tap,
    ),
  };
}

export function startConversationReportTurn(
  ...input: Parameters<typeof prepareConversationReportTurn>
) {
  const turn = prepareConversationReportTurn(...input);
  if (turn)
    return input[0].sendPrompt(turn.sessionId, turn.prompt, turn.sender);
}

/** Keep the same report mode/sender, but return a committed-turn receipt. */
export function startOwnedConversationReportTurn(
  ...input: Parameters<typeof prepareConversationReportTurn>
) {
  const turn = prepareConversationReportTurn(...input);
  if (turn)
    return input[0].sendOwnedPrompt(turn.sessionId, turn.prompt, turn.sender);
}
