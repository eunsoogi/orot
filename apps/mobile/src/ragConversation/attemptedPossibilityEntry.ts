import type { ConversationEntryContext } from '../aiFeatures/integration/conversationIntent';
import type { ConversationSessions } from './conversationSessions';
import type { ConversationSession } from './conversationSessionTypes';
import {
  conversationEntryForSession,
  setConversationEntryForSession,
} from './useConversationEntryIntent';

type RestoredTarget = Pick<ConversationSession, 'dailyReport' | 'entryIntent'>;

// Only the exact failed entry and its old pending target may be released.
const failed = new WeakMap<ConversationEntryContext, RestoredTarget>();
const released = new WeakMap<ConversationEntryContext, RestoredTarget>();

export function markReportEntryFailed(
  entry: ConversationEntryContext,
  restored?: RestoredTarget,
) {
  if (entry.intent === 'possibilities' || entry.intent === 'daily-report')
    failed.set(entry, {
      dailyReport: restored?.dailyReport,
      entryIntent: restored?.entryIntent,
    });
}

export function releasedReportEntry(
  entry?: ConversationEntryContext,
  restored?: RestoredTarget,
) {
  const target = entry && released.get(entry);
  return Boolean(
    target &&
    target.dailyReport === restored?.dailyReport &&
    target.entryIntent === restored?.entryIntent,
  );
}

/** The background voice path must not consume or dispatch an exact failed report. */
export function hasPendingFailedReportEntry(
  store: ConversationSessions,
  id: number,
) {
  const snapshot = store.getSnapshot();
  const session = snapshot.sessions.find(item => item.id === id);
  if (snapshot.activeId !== id || !session) return false;
  const entry = conversationEntryForSession(store, id);
  const target = entry && failed.get(entry);
  return Boolean(
    target &&
    target.dailyReport === session.dailyReport &&
    target.entryIntent === session.entryIntent,
  );
}

/** Explicit report actions can retry the original entry. The next ordinary
 * input releases it once, without changing the saved cards or transcript. */
export function releaseFailedReportEntry(
  store: ConversationSessions,
  id: number,
) {
  const snapshot = store.getSnapshot();
  const session = snapshot.sessions.find(item => item.id === id);
  if (
    snapshot.activeId !== id ||
    !session ||
    session.busy ||
    session.preparingSend ||
    session.quarantined
  )
    return false;
  const entry = conversationEntryForSession(store, id);
  if (releasedReportEntry(entry, session)) return true;
  const target = entry && failed.get(entry);
  if (
    !entry ||
    !target ||
    target.dailyReport !== session.dailyReport ||
    target.entryIntent !== session.entryIntent
  )
    return false;
  const ordinary = {
    intent: 'conversation' as const,
    entryKey: entry.entryKey,
  };
  released.set(ordinary, {
    dailyReport: target.dailyReport,
    entryIntent: target.entryIntent,
  });
  setConversationEntryForSession(store, id, ordinary);
  store.setEntryPrompt(id, undefined);
  return true;
}
