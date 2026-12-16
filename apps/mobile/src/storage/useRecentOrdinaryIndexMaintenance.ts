import { useEffect } from 'react';
import type { RecentMaterialReadyLease } from '../generatedReports/certifiedRecentMaterialPage';
import { currentRecordingProtection } from '../ragConversation/conversationRecordingPickerPage';

/** After owner publication, rebuild compact metadata one bounded transaction
 * at a time. A transient scene/lock retires work, never the displayed page. */
export function useRecentOrdinaryIndexMaintenance(
  lease: RecentMaterialReadyLease | undefined,
) {
  useEffect(() => {
    if (!lease) return;
    let active = true;
    let phase = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const current = () => active && lease.isCurrent();
    const schedule = () => {
      if (!current()) return;
      timer = setTimeout(() => {
        step().catch(() => {
          // After owner/lock replacement the next lease resumes the
          // persisted frontier; no tight retry competes with visible reads.
        });
      }, 50);
    };
    const step = async () => {
      if (!current() || !(await currentRecordingProtection()) || !current())
        return;
      const [summary, conversation, visits, notes] = await Promise.all([
        import('./recentSummaryCatalogIndex'),
        import('./recentConversationCatalogIndex'),
        import('./recentVisitCatalogIndex'),
        import('./recentManualCatalogIndex'),
      ]);
      if (!current()) return;
      const steps = [
        [summary.recentSummaryFill, summary.advanceRecentSummaryIndex],
        [
          conversation.recentConversationFill,
          conversation.advanceRecentConversationIndex,
        ],
        [visits.recentVisitFill, visits.advanceRecentVisitIndex],
        [notes.recentManualFill, notes.advanceRecentManualIndex],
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
