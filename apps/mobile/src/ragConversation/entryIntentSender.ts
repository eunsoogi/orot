import { bindDailyReportMemoryTap } from './conversationDailyReportMemoryJobs';
import type { DailyReportMemoryTap } from '../storage/dailyReportMemoryTap';
import { allowWarmConversationSender } from './warmConversationSender';
import type { ConversationSessions } from './conversationSessions';
import type { ConversationScreenProps } from './ConversationScreenProps';
import type { ConversationSender } from './conversationSessionTypes';
import {
  conversationEntryForSession,
  consumeConversationEntryForSession,
} from './useConversationEntryIntent';
import { conversationIntentRequests } from '../aiFeatures/integration/conversationIntent';
import { bindExplicitRecentHealthSummary } from './explicitRecentHealthSummary';
import {
  markReportEntryFailed,
  releasedReportEntry,
} from './attemptedPossibilityEntry';

/** Retain entry intent for failed retries; a committed summary survives late cancellation. */
export function entryIntentSender(
  store: ConversationSessions,
  id: number,
  send: ConversationScreenProps['onSend'],
  inputOrigin: 'composer' | 'shortcut' = 'shortcut',
  reportOrigin?: 'direct-user-tap',
  reportTap?: DailyReportMemoryTap,
): ConversationSender {
  return buildEntryIntentSender(
    store,
    id,
    send,
    inputOrigin,
    reportOrigin,
    reportTap,
  );
}

/** This owner is created only by the named Summary button's actual quick send. */
export function sendExplicitHealthSummaryQuickPrompt(
  store: ConversationSessions,
  id: number,
  prompt: string,
  send: ConversationScreenProps['onSend'],
  current?: () => boolean,
) {
  return store.sendQuickPrompt(
    id,
    prompt,
    buildEntryIntentSender(
      store,
      id,
      send,
      'shortcut',
      undefined,
      undefined,
      () => store.getSnapshot().activeId === id && (current?.() ?? true),
    ),
  );
}

function buildEntryIntentSender(
  store: ConversationSessions,
  id: number,
  send: ConversationScreenProps['onSend'],
  inputOrigin: 'composer' | 'shortcut' = 'shortcut',
  reportOrigin?: 'direct-user-tap',
  reportTap?: DailyReportMemoryTap,
  healthSummaryShortcutCurrent?: () => boolean,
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
    let committed = false;
    let diagnosticOwnerRetired = false;
    const ownsSummaryChoice =
      selected?.intent === 'health-summary' &&
      selected.entryKey === `conversation-choice:${id}` &&
      healthSummaryShortcutCurrent
        ? () => {
            diagnosticOwnerRetired ||=
              signal?.aborted === true ||
              !healthSummaryShortcutCurrent() ||
              conversationEntryForSession(store, id) !== selected;
            return !diagnosticOwnerRetired;
          }
        : undefined;
    const scopedObserver = {
      ...observer,
      inputOrigin,
      explicitHealthSummaryDiagnosticShortcut: ownsSummaryChoice,
      onSummarySaveSettled(value: boolean) {
        committed = value;
        observer?.onSummarySaveSettled?.(value);
      },
    };
    if (
      ownsSummaryChoice &&
      question === conversationIntentRequests['health-summary'] &&
      restored?.entryPrompt === question
    )
      bindExplicitRecentHealthSummary(scopedObserver, {
        current: ownsSummaryChoice,
        subscribe: listener => store.subscribe(listener),
      });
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
        (!signal?.aborted || committed) &&
        outcome.status !== 'failure' &&
        outcome.status !== 'unavailable'
      ) {
        consumed = true;
        consumeConversationEntryForSession(store, id);
        store.setEntryPrompt(id, undefined);
      }
      return outcome;
    } finally {
      // The kept entry serves the choice's own retry, never a typed turn.
      if (!consumed && selected) markReportEntryFailed(selected, restored);
    }
  };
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
