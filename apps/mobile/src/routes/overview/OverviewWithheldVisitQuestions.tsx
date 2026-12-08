import { useContext } from 'react';
import {
  StartupVisitPreviewReceipt,
  useStartupOverviewGroupReceipt,
} from '../../appEntry/StartupOverviewViewReceipts';

/** Visit Questions belong to one appointment. Without a selected or upcoming
 * appointment there is nothing to prepare, so the Overview withholds the
 * whole card instead of offering a disabled create action. The card's
 * startup receipt is still committed: an absent card is a settled empty
 * state, never a pending read, and it follows the same rule as the shown
 * empty card (only the appointment owner's verified empty releases it). */
export function OverviewWithheldVisitQuestions() {
  const preview = useContext(StartupVisitPreviewReceipt);
  useStartupOverviewGroupReceipt(
    'savedVisitQuestions',
    preview === 'verified-empty' ? 'verified-empty' : undefined,
  );
  return null;
}
