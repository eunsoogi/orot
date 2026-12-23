import type { EvidenceReference } from '@orot/agent-runtime';
import { parseConversationLocator } from '../agent/visitQuestions/conversationEvidence';
import { savedSpanId } from '../agent/visitQuestions/savedSpanReference';
import { savedVisitPeriodId } from '../aiFeatures/integration/savedVisitQuestionHealthContext';
import { parseHealthContextScope } from '../healthEvidence/healthContext/scope';

/** Project only stored identities, never a locator or source data across navigation. */
export function savedVisitRecordsTarget(
  reference: EvidenceReference | undefined,
  includePeriod = false,
) {
  const spanId = savedSpanId(reference);
  if (spanId) return { spanId } as const;
  const source = reference && parseConversationLocator(reference.locator);
  if (source?.kind === 'meal_record')
    return {
      savedConversation: {
        kind: source.kind,
        id: source.id,
        revision: source.revision,
      },
    } as const;
  if (!includePeriod || reference?.sourceKind !== 'personal_record') return;
  const scope = parseHealthContextScope(reference.locator);
  if (!scope) return;
  const id = savedVisitPeriodId(scope);
  if (
    reference.evidenceId === id &&
    reference.sourceId === id &&
    reference.sourceRevision === reference.evidenceRevision
  )
    return { savedPeriod: { id, revision: reference.sourceRevision } } as const;
}

/** The settled Records catalog has already stamped each saved member. Using
 * the per-question counter (not the entire group) rejects a rewritten or
 * deleted/reinserted ID without invalidating an unrelated sibling. */
export function savedVisitCatalogVersions(serialized?: string) {
  if (!serialized) return new Map<string, string>();
  try {
    const entries: unknown = JSON.parse(serialized);
    if (!Array.isArray(entries)) return new Map<string, string>();
    const versions = new Map<string, string>();
    for (const entry of entries) {
      if (
        !Array.isArray(entry) ||
        entry.length !== 2 ||
        typeof entry[0] !== 'string' ||
        versions.has(entry[0]) ||
        typeof entry[1] !== 'number' ||
        !Number.isSafeInteger(entry[1]) ||
        entry[1] <= 0
      )
        return new Map<string, string>();
      versions.set(entry[0], `v1:${entry[1]}`);
    }
    return versions;
  } catch {
    return new Map<string, string>();
  }
}
