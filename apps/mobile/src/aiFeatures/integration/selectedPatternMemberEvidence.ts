import { retainedMembers } from './retainedMaterial';
import type { EvidenceReference } from '@orot/agent-runtime';
import type { LocalHealthEvidenceRecord } from '../../healthEvidence/localEvidenceRepository';
import type {
  EvidenceSourceReadResult,
  LocalEvidenceReferenceRegistry,
} from './evidenceRegistry';
import { countTurns } from '../../healthEvidence/workInTurns';
import { fingerprint } from './evidenceUtils';

type Member = Extract<
  LocalHealthEvidenceRecord,
  { kind: 'health_observation' }
>;
type Group = Readonly<{
  idPrefix:
    | 'selected-pattern-steps:'
    | 'selected-pattern-sleep:'
    | 'selected-pattern-workouts:';
  locatorKind:
    | 'selected_pattern_step_members'
    | 'selected_pattern_sleep_members'
    | 'selected_pattern_workout_members';
  content: string;
  unit?: 'count';
  measurement: number | readonly (string | number | undefined)[];
  ids: readonly string[];
  records: readonly Member[];
  references: ReadonlyMap<string, EvidenceReference>;
  reproveSourceOwner(signal: AbortSignal): Promise<boolean>;
}>;

const turnsByRegistry = new WeakMap<
  LocalEvidenceReferenceRegistry,
  ReturnType<typeof countTurns>
>();

/** The existing exact contributor alias contract: one complete aggregate
 * witness, never a sample. Every original record has its own reader and
 * remains available through the source pill and ordinary capture path. */
export function registerSelectedPatternMemberGroup(
  registry: LocalEvidenceReferenceRegistry,
  group: Group,
): EvidenceReference | undefined {
  const memberIds = new Set(group.ids);
  if (!memberIds.size || memberIds.size !== group.ids.length) return;
  const members = group.ids.map(id => group.references.get(id));
  if (members.some(reference => !reference)) return;
  const exact = members.filter(reference => reference !== undefined);
  const originals = exact.map(reference => registry.resolve(reference));
  if (originals.some(original => !original?.evidenceRevision)) return;
  const records = group.records.filter(row => memberIds.has(row.record.id));
  // Do not issue a receipt that could only ever open a partial document.
  if (
    records.length !== memberIds.size ||
    new Set(records.map(row => row.record.id)).size !== memberIds.size
  )
    return;
  const revision = fingerprint([
    group.measurement,
    group.ids.map((id, index) => [id, originals[index]!.evidenceRevision]),
  ]);
  const id = group.idPrefix + revision;
  const turns = turnsByRegistry.get(registry) ?? countTurns();
  turnsByRegistry.set(registry, turns);
  // The person opens the records that the result counted. When one of them
  // changed or is gone since, the group says that it changed.
  const readSource = async (
    signal: AbortSignal,
  ): Promise<EvidenceSourceReadResult> => {
    if (!(await group.reproveSourceOwner(signal)))
      return { status: 'unavailable' };
    // A result can cite more than 100 days in a row.
    if (turns.due()) await turns.take();
    turns.add(exact.length);
    for (const reference of exact) {
      const member = await registry.readSource(reference, signal);
      if (member.status !== 'available')
        return member.status === 'missing' ? { status: 'changed' } : member;
    }
    return {
      status: 'available',
      document: { sourceKind: 'personal_record', records },
    };
  };
  return registry.add({
    reference: {
      sourceKind: 'personal_record',
      sourceId: id,
      evidenceId: id,
      sourceRevision: revision,
      evidenceRevision: revision,
      reviewState: 'unknown',
      effectiveTime: null,
      ...(group.unit ? { unit: group.unit } : {}),
      locator: { kind: group.locatorKind, version: 1 },
    },
    content: group.content,
    retained: retainedMembers(registry, exact),
    readSource,
    validate: async signal => !signal.aborted,
  });
}
