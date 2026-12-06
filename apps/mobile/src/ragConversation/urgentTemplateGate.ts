import { matchesUrgentWording } from './urgentRequestPattern';

/**
 * Deterministic safety gate for template routing. Any request that the shared
 * urgent check recognizes never reaches the template router, executors,
 * saves or consent prompts, whatever a router would choose; it stays on the
 * ordinary and urgent answer path. There is deliberately no past-context
 * exception: tense and record wording cannot be told apart safely, so a past
 * symptom named as report context also stays an ordinary turn. The only
 * exception is a general knowledge question about an urgent condition with no
 * symptom report, person, time or deliverable (see matchesUrgentWording).
 */
export function blocksTemplateForUrgency(request: string): boolean {
  return matchesUrgentWording(request);
}
