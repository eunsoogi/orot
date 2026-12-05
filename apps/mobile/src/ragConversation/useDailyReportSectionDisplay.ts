import { createContext, useContext, useEffect, useState } from 'react';
import { dailyReportPresentation } from '../aiFeatures/integration/conversationDailyReportText';
import type { AiFeatureServices } from '../aiFeatures/integration/featureServices';
import type { ConversationEntryContext } from '../aiFeatures/integration/conversationIntent';
import type { ConversationReport } from './conversationReportTemplate';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../storage/localDataClearEvents';

/** Read-only lookup of the exact saved Daily Summary behind a chat answer. */
export const DailyReportLookupContext =
  createContext<AiFeatureServices['dailyReport']>(undefined);

type Target = NonNullable<ConversationEntryContext['dailyReport']>;

/** Chat keeps only the Daily Summary text. Display-only roles and per-section
 * evidence counts are restored from the same saved revision, never inferred.
 * The lookup service outlives database owners (it opens the current store on
 * each read), so a committed local-data clear or source deletion hides the
 * counts at once and reads again; only a confirmed saved revision restores them. */
export function useDailyReportSectionDisplay(target: Target | undefined) {
  const feature = useContext(DailyReportLookupContext);
  const key = target
    ? JSON.stringify([target.identity.key, target.runId, target.revision])
    : undefined;
  const [epoch, setEpoch] = useState(0);
  const [state, setState] = useState<{
    key: string;
    feature: typeof feature;
    epoch: number;
    sections?: ConversationReport['sections'];
  }>();
  useEffect(() => {
    if (!feature || !key) return;
    const invalidate = () => setEpoch(value => value + 1);
    const unsubscribeClear = subscribeLocalDataClear(invalidate);
    const unsubscribeSource = subscribeLocalSourceDeletion(invalidate);
    return () => {
      unsubscribeClear();
      unsubscribeSource();
    };
  }, [feature, key]);
  useEffect(() => {
    if (!feature || !target || !key) return;
    let live = true;
    // Each read replaces the previous result: a failed, stale or changed
    // revision clears the counts instead of keeping an earlier success.
    const settle = (sections?: ConversationReport['sections']) => {
      if (live) setState({ key, feature, epoch, sections });
    };
    feature.lookup(target.identity).then(
      saved =>
        settle(
          saved.status === 'saved' &&
            saved.runId === target.runId &&
            saved.revision === target.revision
            ? dailyReportPresentation(saved).sections
            : undefined,
        ),
      () => settle(),
    );
    return () => {
      live = false;
    };
  }, [feature, target, key, epoch]);
  // Another owner's lookup or report never lends its counts to this one.
  return state &&
    state.key === key &&
    state.feature === feature &&
    state.epoch === epoch
    ? state.sections
    : undefined;
}

/** Copy display metadata only onto sections whose heading and text match exactly. */
export function withDailyReportSectionDisplay<T extends ConversationReport>(
  report: T,
  display: ConversationReport['sections'] | undefined,
): T {
  if (!display) return report;
  return {
    ...report,
    sections: report.sections.map(section => {
      const match = display.find(
        item =>
          item.title === section.title &&
          item.content.trim() === section.content.trim(),
      );
      return match
        ? {
            ...section,
            ...(match.list ? { list: true } : {}),
            ...(match.evidenceCount
              ? { evidenceCount: match.evidenceCount }
              : {}),
          }
        : section;
    }),
  };
}
