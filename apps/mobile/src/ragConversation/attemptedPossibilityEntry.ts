import type { ConversationEntryContext } from '../aiFeatures/integration/conversationIntent';
import type { ConversationSessions } from './conversationSessions';
import type { ConversationSession } from './conversationSessionTypes';
import {
  conversationEntryForSession,
  setConversationEntryForSession,
} from './useConversationEntryIntent';

type ComposerRetry = Readonly<{
  store: ConversationSessions;
  id: number;
  userMessageId: number;
  selectionEpoch: number;
  draftEditRevision?: number;
}>;

type RestoredTarget = Pick<ConversationSession, 'dailyReport' | 'entryIntent'>;

// Only the exact failed entry and its old pending target may be released.
const failed = new WeakMap<
  ConversationEntryContext,
  RestoredTarget & { retry?: ComposerRetry }
>();
const released = new WeakMap<ConversationEntryContext, RestoredTarget>();

export function markReportEntryFailed(
  entry: ConversationEntryContext,
  restored?: RestoredTarget,
  retry?: ComposerRetry,
) {
  if (
    entry.intent === 'possibilities' ||
    entry.intent === 'health-summary' ||
    entry.intent === 'daily-report'
  )
    failed.set(entry, {
      dailyReport: restored?.dailyReport,
      entryIntent: restored?.entryIntent,
      retry,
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
  origin: 'composer' | 'voice' = 'composer',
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
  const retry = target.retry;
  const lastUser =
    retry &&
    session.messages
      .slice()
      .reverse()
      .find(row => row.role === 'user');
  // Sending the exact app-restored failed prompt is a retry. Any edit (even
  // retyping identical text), different message, or different owner is new input.
  // A separate voice turn never sends that composer draft, even if it remains visible.
  if (
    origin === 'composer' &&
    retry?.store === store &&
    retry.id === id &&
    retry.selectionEpoch === store.selectionEpoch(id) &&
    retry.draftEditRevision === session.draftEditRevision &&
    lastUser?.failed &&
    lastUser.id === retry.userMessageId &&
    lastUser.content === session.draft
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
