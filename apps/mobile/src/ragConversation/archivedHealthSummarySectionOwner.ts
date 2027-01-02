import { subscribeConversationVisibility } from '../storage/conversationVisibilityEvents';
import {
  subscribeLocalDataClear,
  subscribeConversationSourceDeletion,
} from '../storage/localDataClearEvents';
import { visibleSavedHistoryDisplay } from './conversationSavedHistoryDisplay';
import type { ConversationSessions } from './conversationSessions';

/** Whether the displayed section is still the same. A stop of the request does
 * not end it, because a section that is already stored is still confirmed. */
export type ArchivedHealthSummarySection = {
  readonly revision: string;
  readonly signal: AbortSignal;
  readonly current: () => boolean;
  readonly confirmProtected: () => Promise<boolean>;
};

export function bindArchivedHealthSummarySection(
  store: ConversationSessions,
  sessionId: number,
  report: { artifactId: string; summaryRevision: string },
  currentOwner: () => boolean,
  signal: AbortSignal,
) {
  const current = () => {
    const session = store
      .getSnapshot()
      .sessions.find(row => row.id === sessionId);
    return (
      currentOwner() &&
      !!session &&
      !!visibleSavedHistoryDisplay(session)?.some(({ row }) => {
        if (row.kind !== 'answer' || row.id !== report.artifactId) return false;
        const saved = row.healthSummary?.analysis.savedSummary;
        return (
          row.healthSummary?.archivedSummaryRevision ===
            report.summaryRevision &&
          saved?.status === 'saved' &&
          !saved.sourceChanged
        );
      })
    );
  };
  if (!current() || signal.aborted) return;
  const scope = new AbortController();
  const cleanups: Array<() => void> = [];
  const dispose = () => {
    scope.abort();
    for (const close of cleanups.splice(0)) close();
  };
  const invalidated = dispose;
  // Only visibility, clear or deletion retires the section; lock does not.
  cleanups.push(
    subscribeConversationVisibility(invalidated),
    subscribeLocalDataClear(invalidated),
    subscribeConversationSourceDeletion(invalidated),
  );
  return {
    dispose,
    section: {
      revision: report.summaryRevision,
      signal: scope.signal,
      current: () => !scope.signal.aborted && current(),
      async confirmProtected() {
        return !scope.signal.aborted && current();
      },
    } satisfies ArchivedHealthSummarySection,
  };
}
