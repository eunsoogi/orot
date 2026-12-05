import { projectSavedArchivedCitations } from '../ragConversation/savedArchivedCitations';
import { savedCitationSourceCount } from '../ragConversation/evidenceSourceCount';

/** Attach an archived answer's display-only citations and the number of
 * distinct stored sources behind them; rows without citations stay as they are. */
export function withSavedCitations<T extends object>(
  row: T,
  citations: unknown,
): T {
  const savedCitations = projectSavedArchivedCitations(citations);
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
