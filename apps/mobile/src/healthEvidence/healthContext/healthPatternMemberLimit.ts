import type { HealthContextWindow } from './types';
import { validateHealthContextWindow } from './window';

const dayMs = 86_400_000;
const baseDays = 14;
const baseMembers = 2048;

/** The most records of one kind a selected comparison may read in detail.
 * The two-week allowance grows with the period, so a person who records
 * equally often every day keeps a question when they choose a longer one.
 * Recommendation and the selected reader must pass the same window. */
export function selectedPatternMemberLimit(window: HealthContextWindow) {
  const { from, to } = validateHealthContextWindow(window);
  const days = Math.round((to - from) / dayMs);
  return Math.ceil((baseMembers * Math.max(baseDays, days)) / baseDays);
}
