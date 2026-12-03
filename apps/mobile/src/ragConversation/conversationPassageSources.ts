import type { EvidenceReference } from '@orot/agent-runtime';
import { localClaimKey, type LocalClaimPassage } from './localEvidenceClaims';

export const passageBreak = /\n\n+/u;

/** Bind only unique complete passages to exact citations still present on this
 * row. Plain model prose and historical answers without a binding fall back to
 * the answer-level source controls. */
export function conversationPassageSources(
  bodies: readonly string[],
  passages: readonly LocalClaimPassage[],
  citations: readonly EvidenceReference[],
): ReadonlyMap<string, EvidenceReference> {
  const paragraphs = bodies.flatMap(body => body.trimEnd().split(passageBreak));
  const sources = new Map<string, EvidenceReference>();
  for (const passage of passages) {
    if (
      paragraphs.filter(text => text === passage.text).length !== 1 ||
      passages.filter(other => other.text === passage.text).length !== 1
    )
      continue;
    const identity = localClaimKey(passage.identity);
    const matches = citations.filter(ref => localClaimKey(ref) === identity);
    if (matches.length === 1 && matches[0]?.sourceKind === 'personal_record')
      sources.set(passage.text, matches[0]);
  }
  return sources;
}
