import { fingerprint } from '../aiFeatures/integration/evidenceUtils';

/** The local display keeps only identities and fingerprints of the exact
 * observation fields that establish a measured value and its original source.
 * No raw record is prefetched for the source sheet. */
const field = (name: string) => `json_extract(r.payload_json, '$.${name}')`;
export const overviewObservationMemberSql = `json_array(r.id, r.effective_at,
  r.recorded_at, r.ingested_at, ${[
    'effectiveAt',
    'recordedAt',
    'ingestedAt',
    'concept',
    'observationKind',
    'value',
    'startedAt',
    'endedAt',
    'provenance',
    'reviewState',
    'workout',
    'heartRateSampleSummary',
  ]
    .map(field)
    .join(', ')})`;

export type ObservationMember = Readonly<{ id: string; revision: string }>;

export function overviewObservationMember(
  value: unknown,
): ObservationMember | undefined {
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return;
    }
  }
  if (!Array.isArray(value) || typeof value[0] !== 'string') return;
  return { id: value[0], revision: fingerprint(value) };
}

const memberships = new WeakMap<object, readonly ObservationMember[]>();
export function setObservationMembers<T extends object>(
  target: T,
  members: readonly ObservationMember[],
) {
  if (members.length) memberships.set(target, members);
  return target;
}

export function observationMembers(target: object | null | undefined) {
  return target ? memberships.get(target) : undefined;
}

export function captureObservationMembers<T extends object>(
  target: T,
  grouped: unknown,
) {
  if (typeof grouped !== 'string') return target;
  const rows: unknown = JSON.parse(grouped);
  if (!Array.isArray(rows)) return target;
  const members = rows.map(overviewObservationMember);
  return members.every(member => member !== undefined)
    ? setObservationMembers(target, members)
    : target;
}

export function combineObservationMembers(
  groups: readonly (object | undefined)[],
) {
  const members = new Map<string, ObservationMember>();
  for (const group of groups) {
    const selected = observationMembers(group);
    if (!selected?.length) return [];
    for (const member of selected) {
      const previous = members.get(member.id);
      if (previous && previous.revision !== member.revision) return [];
      members.set(member.id, member);
    }
  }
  return [...members.values()].sort((a, b) => a.id.localeCompare(b.id));
}
