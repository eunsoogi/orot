import type { EvidenceReference } from '@orot/agent-runtime';
import type { SqlDatabase } from '@orot/storage';
import type { LocalHealthEvidenceRecord } from '../../healthEvidence/localEvidenceRepository';
import { acquireIndependentReadEpoch } from '../../storage/protectedReadEpoch';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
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
  reproveMembership?(signal: AbortSignal): Promise<boolean>;
}>;

const sleepReadFences = new WeakMap<
  LocalEvidenceReferenceRegistry,
  Map<string, SqlDatabase>
>();

const turnsByRegistry = new WeakMap<
  LocalEvidenceReferenceRegistry,
  ReturnType<typeof countTurns>
>();

/** Only exact sleep aliases issued by this reader carry a route-spanning fence. */
export function selectedPatternSleepSourceFence(
  registry: LocalEvidenceReferenceRegistry,
  reference: EvidenceReference,
) {
  const id = registry.resolve(reference)?.evidenceId;
  const database = id && sleepReadFences.get(registry)?.get(id);
  return database
    ? { proof: acquireIndependentReadEpoch(database) }
    : undefined;
}

/** The existing exact contributor alias contract: one complete aggregate
 * witness, never a sample. Every original record has its own reproof and
 * remains available through the source pill and ordinary capture path. */
export function registerSelectedPatternMemberGroup(
  database: SqlDatabase,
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
  const reproveMembership = group.reproveMembership;
  if (reproveMembership) {
    let fences = sleepReadFences.get(registry);
    if (!fences) sleepReadFences.set(registry, (fences = new Map()));
    fences.set(id, database);
  }
  const turns = turnsByRegistry.get(registry) ?? countTurns();
  turnsByRegistry.set(registry, turns);
  const reproveMembers = async (signal: AbortSignal) => {
    // A result can prove more than 100 days in a row.
    if (turns.due()) await turns.take();
    turns.add(exact.length);
    return !signal.aborted && registry.revalidateEvidence(exact, signal);
  };
  async function validateSleep(
    signal: AbortSignal,
    proof: NonNullable<ReturnType<typeof acquireIndependentReadEpoch>>,
  ) {
    return (
      !!reproveMembership &&
      !signal.aborted &&
      proof.current() &&
      (await group.reproveSourceOwner(signal)) &&
      (await reproveMembers(signal)) &&
      (await reproveMembership(signal)) &&
      (await group.reproveSourceOwner(signal)) &&
      proof.current() &&
      !signal.aborted
    );
  }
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
    // The registry calls this again after opening a source. A newly
    // contributing row can leave every prior member valid, so reprove the
    // same episode membership under a fresh epoch before accepting the open.
    async validate(signal) {
      if (!reproveMembership) return reproveMembers(signal);
      const proof = acquireIndependentReadEpoch(database);
      if (!proof) return false;
      try {
        return (
          (await validateSleep(signal, proof)) &&
          proof.current() &&
          !signal.aborted
        );
      } finally {
        proof.dispose();
      }
    },
    async readSource(signal) {
      const proof = acquireIndependentReadEpoch(database);
      if (!proof) return { status: 'unavailable' };
      try {
        const current = reproveMembership
          ? await validateSleep(signal, proof)
          : (await group.reproveSourceOwner(signal)) &&
            (await reproveMembers(signal)) &&
            proof.current() &&
            !signal.aborted;
        if (!current || !proof.current() || signal.aborted)
          return { status: 'changed' };
        return {
          status: 'available',
          document: { sourceKind: 'personal_record', records },
        };
      } finally {
        proof.dispose();
      }
    },
  });
}
