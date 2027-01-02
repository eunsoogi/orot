import { isRecordKind } from '@orot/storage';
import type {
  ScopedEvidenceGroup,
  ScopedEvidenceGroupSpec,
  ScopedEvidenceMemberKind,
} from './scopedEvidenceProof';

export function canonicalScopedEvidence(
  value: unknown,
  active = new Set<object>(),
): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'string')
    return JSON.stringify(value);
  if (typeof value === 'number' && Number.isFinite(value))
    return Object.is(value, -0) ? '-0' : JSON.stringify(value);
  if (!Array.isArray(value) || active.has(value))
    throw new Error('Incomplete scoped evidence projection.');
  // An omitted array slot or non-index property must not become a null or disappear.
  if (Object.keys(value).length !== value.length)
    throw new Error('Incomplete scoped evidence tuple.');
  active.add(value);
  try {
    const entries: string[] = [];
    for (let i = 0; i < value.length; i++) {
      if (!Object.hasOwn(value, i)) throw new Error('Missing evidence field.');
      entries.push(canonicalScopedEvidence(value[i], active));
    }
    return '[' + entries.join(',') + ']';
  } finally {
    active.delete(value);
  }
}

const text = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0;
const memberKind = (value: unknown) =>
  value === 'meal_time' || (typeof value === 'string' && isRecordKind(value));
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Declared complete groups are compared in canonical order, without allowing
 * duplicate identities, unknown kinds or conflicting revisions. */
export function canonicalScopeGroups(
  expectedGroups: readonly ScopedEvidenceGroupSpec[],
  groupRows: readonly ScopedEvidenceGroup[],
) {
  const expected = new Map<string, Set<ScopedEvidenceMemberKind>>();
  const revisions = new Map<string, string>();
  const groups = new Map<string, string>();
  for (const spec of expectedGroups) {
    if (!text(spec.key) || expected.has(spec.key) || !spec.kinds.length) return;
    const kinds = new Set(spec.kinds);
    if (kinds.size !== spec.kinds.length || !spec.kinds.every(memberKind))
      return;
    expected.set(spec.key, kinds);
  }
  for (const group of groupRows) {
    const kinds = expected.get(group.key);
    if (!kinds || groups.has(group.key) || group.complete !== true) return;
    const members = new Map<string, string>();
    for (const member of group.members) {
      if (
        !kinds.has(member.kind) ||
        !text(member.id) ||
        !text(member.revision) ||
        !Array.isArray(member.projection) ||
        !member.projection.length
      )
        return;
      const key = canonicalScopedEvidence([member.kind, member.id]);
      const previous = revisions.get(key);
      if (
        members.has(key) ||
        (previous !== undefined && previous !== member.revision)
      )
        return;
      revisions.set(key, member.revision);
      members.set(
        key,
        canonicalScopedEvidence([member.revision, member.projection]),
      );
    }
    groups.set(
      group.key,
      canonicalScopedEvidence([
        [...kinds].sort(compare),
        [...members.entries()].sort(([a], [b]) => compare(a, b)),
      ]),
    );
  }

  return [...groups.entries()].sort(([a], [b]) => compare(a, b));
}
