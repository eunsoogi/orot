import { useOverviewArtifactReceipt } from './overviewArtifactReceipt';

/** Visit Questions belong to one appointment. Without a selected or upcoming
 * appointment (or with an ineligible one that has no saved questions) there
 * is nothing to prepare, so the Overview withholds the whole card instead of
 * offering a disabled create action. It renders nothing, so the section gap
 * stays a single gap. The startup receipt is still committed with the same
 * rule as the shown card: an absent card is a settled state, never a pending
 * read, and only the appointment owner's verified empty releases it. */
export function OverviewWithheldVisitQuestions({
  status,
}: {
  readonly status: 'empty' | 'loading' | 'error' | 'ineligible';
}) {
  useOverviewArtifactReceipt('visit-questions', status);
  return null;
}
