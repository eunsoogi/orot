import type { EvidenceItem, EvidenceReference } from '@orot/agent-runtime';
import { t } from '../i18n';

export type LocalClaimIdentity = Pick<
  EvidenceReference,
  | 'sourceKind'
  | 'sourceId'
  | 'sourceRevision'
  | 'evidenceId'
  | 'evidenceRevision'
>;

export interface LocalClaimPassage {
  readonly text: string;
  readonly identity: LocalClaimIdentity;
}

/** Optional app-validated projections for answers composed from record evidence. */
export interface LocalClaimAnswer {
  readonly localReferences?: readonly LocalClaimIdentity[];
  readonly localClaimPassages?: readonly LocalClaimPassage[];
}

/** Every rendered record must have an exact validated citation, and vice versa. */
export function localClaimsMatch(
  rendered: readonly LocalClaimIdentity[],
  citations: readonly EvidenceReference[],
): boolean {
  const records = citations.filter(
    item => item.sourceKind === 'personal_record',
  );
  const left = rendered.map(localClaimKey);
  const right = records.map(localClaimKey);
  return (
    left.length === new Set(left).size &&
    right.length === new Set(right).size &&
    left.length === right.length &&
    left.every(id => right.includes(id))
  );
}

export function localClaimKey(item: LocalClaimIdentity): string {
  return JSON.stringify([
    item.sourceKind,
    item.sourceId,
    item.sourceRevision,
    item.evidenceId,
    item.evidenceRevision,
  ]);
}

/** Render complete source text only, so model prose cannot alter a personal record. */
export function renderLocalClaims(
  value: unknown,
  items: readonly EvidenceItem[],
):
  | {
      answer: string;
      references: LocalClaimIdentity[];
      passages: LocalClaimPassage[];
    }
  | undefined {
  if (!Array.isArray(value) || value.length === 0 || value.length > 5)
    return undefined;
  const passages: LocalClaimPassage[] = [];
  const references: LocalClaimIdentity[] = [];
  for (const candidate of value) {
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate))
      return undefined;
    const c = candidate as Record<string, unknown>;
    const matches = items.filter(
      item =>
        item.sourceKind === 'personal_record' &&
        item.sourceRevision === c.sourceRevision &&
        item.evidenceId === c.evidenceId &&
        item.evidenceRevision === c.evidenceRevision,
    );
    if (
      matches.length !== 1 ||
      typeof c.span !== 'string' ||
      !c.span.trim() ||
      c.span !== matches[0]!.content ||
      c.span.length > 2000
    )
      return undefined;
    const item = matches[0]!;
    const identity = {
      sourceKind: item.sourceKind,
      sourceId: item.sourceId,
      sourceRevision: item.sourceRevision,
      evidenceId: item.evidenceId,
      evidenceRevision: item.evidenceRevision,
    };
    references.push(identity);
    passages.push({
      identity,
      text: t('ragConversation.literature.recordSourceText', { span: c.span }),
    });
  }
  return {
    answer: passages.map(passage => passage.text).join('\n\n'),
    references,
    passages,
  };
}
