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

type Members = () => readonly ObservationMember[];
const memberships = new WeakMap<object, Members>();

export function setObservationMembers<T extends object>(
  target: T,
  members: Members | undefined,
) {
  if (members) memberships.set(target, members);
  return target;
}

/** Only an opened source sheet needs the members. Decoding thousands of rows
 * for every chart read held the JavaScript thread before the first display. */
export function onDemand<T>(read: () => T): () => T {
  let held: { readonly value: T } | undefined;
  return () => (held ??= { value: read() }).value;
}

export function observationMembers(target: object | null | undefined) {
  const members = target ? memberships.get(target)?.() : undefined;
  return members?.length ? members : undefined;
}

/** Whether the row values name members, without decoding any of them. */
export function hasObservationMembers(target: object | null | undefined) {
  return !!target && memberships.has(target);
}

function decodeMembers(values: readonly unknown[]) {
  const members = values.map(overviewObservationMember);
  return members.every(member => member !== undefined) ? members : [];
}

export function captureObservationMember<T extends object>(
  target: T,
  value: unknown,
) {
  return setObservationMembers(
    target,
    typeof value === 'string'
      ? onDemand(() => decodeMembers([value]))
      : undefined,
  );
}

export function captureObservationMembers<T extends object>(
  target: T,
  grouped: unknown,
) {
  return setObservationMembers(
    target,
    typeof grouped === 'string' && grouped !== '[]'
      ? onDemand(() => {
          const rows: unknown = JSON.parse(grouped);
          return Array.isArray(rows) ? decodeMembers(rows) : [];
        })
      : undefined,
  );
}

export function combineObservationMembers(
  groups: readonly (object | undefined)[],
): Members | undefined {
  if (!groups.length || !groups.every(hasObservationMembers)) return;
  const reads = groups.map(group => memberships.get(group!)!);
  return onDemand(() => {
    const members = new Map<string, ObservationMember>();
    for (const read of reads) {
      const selected = read();
      if (!selected.length) return [];
      for (const member of selected) {
        const previous = members.get(member.id);
        if (previous && previous.revision !== member.revision) return [];
        members.set(member.id, member);
      }
    }
    return [...members.values()].sort((a, b) => a.id.localeCompare(b.id));
  });
}
