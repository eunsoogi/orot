import { createContext, useContext, useEffect, useState } from 'react';
import { dailyReportPresentation } from '../aiFeatures/integration/conversationDailyReportText';
import type { AiFeatureServices } from '../aiFeatures/integration/featureServices';
import type { ConversationEntryContext } from '../aiFeatures/integration/conversationIntent';
import type { ConversationReport } from './conversationReportTemplate';

/** Read-only lookup of the exact saved Daily Summary behind a chat answer. */
export const DailyReportLookupContext =
  createContext<AiFeatureServices['dailyReport']>(undefined);

type Target = NonNullable<ConversationEntryContext['dailyReport']>;

/** Chat keeps only the Daily Summary text. Display-only roles and per-section
 * evidence counts are restored from the same saved revision, never inferred. */
export function useDailyReportSectionDisplay(target: Target | undefined) {
  const feature = useContext(DailyReportLookupContext);
  const key = target
    ? JSON.stringify([target.identity.key, target.runId, target.revision])
    : undefined;
  const [state, setState] = useState<{
    key: string;
    sections: ConversationReport['sections'];
  }>();
  useEffect(() => {
    if (!feature || !target || !key) return;
    let live = true;
    feature.lookup(target.identity).then(
      saved => {
        if (
          live &&
          saved.status === 'saved' &&
          saved.runId === target.runId &&
          saved.revision === target.revision
        )
          setState({ key, sections: dailyReportPresentation(saved).sections });
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [feature, target, key]);
  return state && state.key === key ? state.sections : undefined;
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
