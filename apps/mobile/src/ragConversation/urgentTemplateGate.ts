import { matchesUrgentWording } from './urgentRequestPattern';

/**
 * Layer-1 deterministic safety gate for template routing, shared with
 * `validateInitialConversationResponse`. Any request matched here stops before
 * model selection, router execution, or consent prompts (`0` router calls) and
 * stays on the ordinary and urgent answer path. Context-dependent non-urgent
 * inputs pass to Layer 2 (`generateConversationTemplateProposal`), which can
 * only add urgent blocks (`FinalBlock = Layer1 || Layer2UrgentOrInvalid`).
 */
export function blocksTemplateForUrgency(request: string): boolean {
  return matchesUrgentWording(request);
}
