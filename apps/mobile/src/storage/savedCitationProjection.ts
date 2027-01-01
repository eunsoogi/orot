import { projectSavedArchivedCitations } from '../ragConversation/savedArchivedCitations';
import {
  evidenceSourceKey,
  savedCitationSourceCount,
} from '../ragConversation/evidenceSourceCount';

import type { ConversationHistoryPresentation } from './conversationArchivePresentationRow';

/** Keep the established citation retirement policy for saved reports, using
 * the already decoded owned Pattern result and legacy report disposition. */
export function isArchivedReportCitationPresentation(
  row: Extract<
    ConversationHistoryPresentation,
    { status: 'complete' | 'partial' }
  >,
  value: Record<string, unknown> | undefined,
) {
  return Boolean(
    row.healthPattern ||
    value?.dailyReport ||
    value?.healthSummary ||
    value?.visitQuestions ||
    value?.possibilityOriginal ||
    value?.entryIntent === 'possibilities',
  );
}

/** Attach an archived answer's display-only citations and the number of
 * distinct stored sources behind them; rows without citations stay as they are. */
export function withSavedCitations<T extends object>(
  row: T,
  citations: unknown,
): T {
  const stored: readonly unknown[] = Array.isArray(citations) ? citations : [];
  const seen = new Set<string>();
  const savedCitations = projectSavedArchivedCitations(citations).filter(
    item => {
      const witness = evidenceSourceKey(stored[item.ordinal]);
      if (witness === undefined) return false;
      // One search citation can expose several independently openable links.
      const key = JSON.stringify([witness, item.publicOrdinal ?? null]);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    },
  );
  return savedCitations.length
    ? {
        ...row,
        savedCitations,
        savedCitationSourceCount: savedCitationSourceCount(
          citations,
          savedCitations,
        ),
      }
    : row;
}
