import { bindDailyReportMemoryTap } from './conversationDailyReportMemoryJobs';
import type { DailyReportMemoryTap } from '../storage/dailyReportMemoryTap';
import { allowWarmConversationSender } from './warmConversationSender';
import { allowReportConversationLease } from './reportConversationSender';
import type { ConversationSessions } from './conversationSessions';
import type { ConversationScreenProps } from './ConversationScreenProps';
import type { ConversationSender } from './conversationSessionTypes';
import {
  conversationEntryForSession,
  consumeConversationEntryForSession,
} from './useConversationEntryIntent';
import {
  markReportEntryFailed,
  releasedReportEntry,
} from './attemptedPossibilityEntry';

/** Retain entry intent for failed retries until a send settles successfully. */
export function entryIntentSender(
  store: ConversationSessions,
  id: number,
  send: ConversationScreenProps['onSend'],
  inputOrigin: 'composer' | 'shortcut' = 'shortcut',
  reportOrigin?: 'direct-user-tap',
  reportTap?: DailyReportMemoryTap,
): ConversationSender {
  // Freeze the selected source before storage preflight can yield to another selection.
  const selected = conversationEntryForSession(store, id);
  const restored = store.getSnapshot().sessions.find(item => item.id === id);
  const released = releasedReportEntry(selected, restored);
  const dispatch: ConversationSender = async (
    question,
    history,
    signal,
    observer,
  ) => {
    // Restored targets keep priority and never acquire model-suggested coordinates.
    const context = released
      ? selected
      : selected && selected.intent !== 'conversation'
        ? {
            ...selected,
            ...(restored?.dailyReport
              ? { dailyReport: restored.dailyReport }
              : {}),
          }
        : restored?.dailyReport
          ? {
              intent: restored.entryIntent ?? ('conversation' as const),
              entryKey: 'restored',
              dailyReport: restored.dailyReport,
            }
          : restored?.entryIntent === 'possibilities' &&
              (!selected || selected.intent === 'conversation')
            ? { intent: 'possibilities' as const, entryKey: 'restored' }
            : selected;
    const scopedObserver = { ...observer, inputOrigin };
    if (reportOrigin && reportTap)
      bindDailyReportMemoryTap(scopedObserver, reportTap);
    let consumed = false;
    try {
      const outcome = context
        ? await send(
            question,
            history,
            signal,
            scopedObserver,
            reportOrigin && selected?.intent === 'daily-report'
              ? { ...context, directDailyReportRequest: true }
              : context,
          )
        : await send(question, history, signal, scopedObserver);
      if (
        !signal?.aborted &&
        outcome.status !== 'failure' &&
        outcome.status !== 'unavailable'
      ) {
        consumed = true;
        consumeConversationEntryForSession(store, id);
        store.setEntryPrompt(id, undefined);
      }
      return outcome;
    } finally {
      // A failed or cancelled report entry stays marked, so only an explicit
      // report action or the next ordinary input can release it.
      if (
        !consumed &&
        selected &&
        conversationEntryForSession(store, id) === selected
      )
        markReportEntryFailed(selected, restored);
    }
  };
  if (
    inputOrigin === 'shortcut' &&
    !released &&
    !restored?.dailyReport &&
    ((selected?.intent === 'daily-report' &&
      reportOrigin === 'direct-user-tap') ||
      (selected?.intent === 'possibilities' &&
        selected.directOverviewPossibilityRequest))
  )
    allowReportConversationLease(dispatch);
  return (released || !restored?.dailyReport) &&
    !selected?.dailyReport &&
    (!selected?.reportRequest || selected.intent === 'conversation') &&
    !selected?.appointmentId &&
    (!selected ||
      selected.intent === 'conversation' ||
      selected.intent === 'possibilities')
    ? allowWarmConversationSender(dispatch)
    : dispatch;
}
