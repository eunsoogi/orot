import type { EvidenceItem } from '@orot/agent-runtime';
import type { LocalEvidenceIdentityResolver } from '../aiFeatures/integration/deletionAwareEvidence';
import { parseHealthContextScope } from '../healthEvidence/healthContext/scope';
import { stableJson } from '../aiFeatures/integration/evidenceUtils';
import { isObject } from './taskHistory';

export function deduplicateOwnedHealthScout(
  wire: unknown,
  items: readonly EvidenceItem[],
  owns?: (item: EvidenceItem) => boolean,
  resolve?: LocalEvidenceIdentityResolver,
): unknown {
  if (
    !owns ||
    !resolve ||
    !Array.isArray(wire) ||
    wire.length !== items.length ||
    wire.length < 2
  )
    return wire;
  const seenIds = new Set<string>();
  const originalRows = new Set<string>();
  const distinct: unknown[] = [];
  for (const [index, item] of items.entries()) {
    const row: unknown = wire[index];
    if (
      !isObject(row) ||
      row.evidenceId !== item.evidenceId ||
      row.sourceKind !== item.sourceKind ||
      row.content !== item.content ||
      seenIds.has(item.evidenceId)
    )
      return wire;
    seenIds.add(item.evidenceId);
    if (item.sourceKind === 'personal_record' && owns(item)) {
      const original = resolve(item);
      if (
        original?.sourceKind === 'personal_record' &&
        original.sourceId.startsWith('health-context-') &&
        original.sourceRevision &&
        original.evidenceRevision &&
        parseHealthContextScope(original.locator)
      ) {
        const projected = Object.fromEntries(
          Object.entries(row).filter(([key]) => key !== 'evidenceId'),
        );
        const key = JSON.stringify([
          stableJson(original),
          JSON.stringify(projected),
        ]);
        if (originalRows.has(key)) continue;
        originalRows.add(key);
      }
    }
    distinct.push(row);
  }
  return distinct.length === wire.length ? wire : distinct;
}

export function omitEmptyPossibilityPromptFields(
  retained: Record<string, unknown>,
) {
  for (const key of [
    'previousConversation',
    'priorDialogue',
    'evidence',
    'coverage',
    'conflicts',
  ]) {
    const entries = retained[key];
    if (Array.isArray(entries) && !entries.length) delete retained[key];
  }
  if (retained.priorDialogueOmitted === false)
    delete retained.priorDialogueOmitted;
}
