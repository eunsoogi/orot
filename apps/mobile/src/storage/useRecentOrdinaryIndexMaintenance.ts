import { useEffect } from 'react';
import type { RecentMaterialReadyLease } from '../generatedReports/certifiedRecentMaterialPage';
import { currentRecordingProtection } from '../ragConversation/conversationRecordingPickerPage';

const protectionRetryDelays = [125, 250] as const;

/** After owner publication, rebuild compact metadata one bounded transaction
 * at a time. A transient scene/lock retires work, never the displayed page. */
export function useRecentOrdinaryIndexMaintenance(
  lease: RecentMaterialReadyLease | undefined,
) {
  useEffect(() => {
    if (!lease) return;
    let active = true;
    let phase = 0;
    let protectionRetry = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const current = () => active && lease.isCurrent();
    const schedule = (delay = 50) => {
      if (!current()) return;
      timer = setTimeout(() => {
        timer = undefined;
        step().catch(() => {
          // After owner/lock replacement the next lease resumes the
          // persisted frontier; no tight retry competes with visible reads.
        });
      }, delay);
    };
    const step = async () => {
      if (!current()) return;
      const available = await currentRecordingProtection();
      if (!current()) return;
      if (!available) {
        // A temporary bridge failure can leave the adopted lease intact.
        // Retry only its protection check, never SQLite without fresh proof.
        const delay = protectionRetryDelays[protectionRetry];
        if (delay !== undefined) {
          protectionRetry += 1;
          schedule(delay);
        }
        return;
      }
      protectionRetry = 0;
      const [summary, conversation, visits, notes, history] = await Promise.all(
        [
          import('./recentSummaryCatalogIndex'),
          import('./recentConversationCatalogIndex'),
          import('./recentVisitCatalogIndex'),
          import('./recentManualCatalogIndex'),
          import('./conversationSessionList'),
        ],
      );
      if (!current()) return;
      const steps = [
        [summary.recentSummaryFill, summary.advanceRecentSummaryIndex],
        [
          conversation.recentConversationFill,
          conversation.advanceRecentConversationIndex,
        ],
        [visits.recentVisitFill, visits.advanceRecentVisitIndex],
        [notes.recentManualFill, notes.advanceRecentManualIndex],
        // Conversations used since the last pass return to History's index.
        [
          history.conversationSessionListPending,
          history.advanceConversationSessionList,
        ],
      ] as const;
      const next = steps[phase];
      if (!next) return;
      const [fill, advance] = next;
      let complete = false;
      await lease.database.transaction(async tx => {
        const tables = await tx.execute(
          "SELECT name FROM sqlite_master WHERE type='table' AND name=?",
          [fill],
        );
        if (!current()) throw new Error('Recent catalog index owner changed.');
        complete = tables.rows.length === 0 || (await advance(tx, current));
      });
      if (complete) phase += 1;
      if (phase < steps.length && current()) schedule();
    };
    schedule();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [lease]);
}
