import type { EvidenceReference } from '@orot/agent-runtime';
import { overviewStepLocator } from './overviewStepRetainedEvidence';

const earlierResultViews: readonly unknown[] = [
  'overview_daily_report',
  'overview_possibility',
  'prepared_visit_questions',
];

/** Whether a saved answer opens this source by the identity it was saved with:
 * an Overview figure, the next appointment or a view of an earlier AI result.
 * Before a restart `openAnswerSource` opens the same sources. */
export function openedAsUsed({
  reference: { locator },
}: {
  readonly reference: Pick<EvidenceReference, 'locator'>;
}) {
  if (overviewStepLocator(locator)) return true;
  if (!locator || typeof locator !== 'object' || Array.isArray(locator))
    return false;
  const { kind, view } = locator as Readonly<Record<string, unknown>>;
  return kind === 'live_next_appointment' || earlierResultViews.includes(view);
}
