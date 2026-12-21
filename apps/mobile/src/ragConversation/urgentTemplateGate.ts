import type { ConversationTemplateUrgency } from '@orot/agent-runtime';
import { matchesUrgentWording } from './urgentRequestPattern';

/**
 * Shared two-tier urgency gate for template routing across every provider.
 *
 * Layer 1 (`matchesUrgentWording`) is a deterministic high-recall floor with
 * no context exceptions. When called without a router classification (or when
 * the router is unavailable, fails, times out, or omits urgency), the gate
 * fails closed using the deterministic floor.
 *
 * Layer 2 (the existing router model's `urgency` classification) decides
 * context: informational questions, past-record references, everyday idioms,
 * and non-emergency numbers such as a heart rate of 119. A router `urgent`
 * classification always blocks templates, even if the deterministic floor did
 * not match.
 */
export function blocksTemplateForUrgency(
  request: string,
  urgency?: ConversationTemplateUrgency,
): boolean {
  if (urgency === 'urgent') return true;
  if (urgency === 'not-urgent') return false;
  return matchesUrgentWording(request);
}
