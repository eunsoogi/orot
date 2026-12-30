import type { ScopedEvidenceMutationWitness } from './scopedEvidenceMutation';
import {
  composeScopedMutationRules,
  type ScopedRowPredicate,
} from './scopedMutationSql';
import { scopedRecordMarkerPredicates } from './scopedRecordMarkerPredicates';
import type { SqlExecutor } from '@orot/storage';
import { stableJson } from '../../aiFeatures/integration/evidenceUtils';
import type { HealthContextWindow } from './types';
import {
  createScopedEvidenceReceipt,
  type ScopedEvidenceGroup,
  type ScopedEvidenceGroupSpec,
  type ScopedEvidenceMemberKind,
  type ScopedEvidenceValue,
} from './scopedEvidenceProof';

export type PatternMembershipKind =
  'quantity' | 'steps' | 'workout' | 'sleep' | 'meal';
export type PatternScopedSelection = Readonly<{
  selector(): readonly ScopedEvidenceValue[];
  required: readonly PatternMembershipKind[];
}>;
export function patternScopedSelection(
  planId: string,
  window: HealthContextWindow,
  required: readonly PatternMembershipKind[],
): PatternScopedSelection {
  return { selector: () => [planId, stableJson(window)], required };
}
type Reading = {
  signal: AbortSignal;
  specs: ScopedEvidenceGroupSpec[];
  groups: ScopedEvidenceGroup[];
  kinds: Set<PatternMembershipKind>;
  keys: Set<string>;
  mutations: ScopedRowPredicate[];
  mutationMissing: boolean;
  failed: boolean;
};
const readings = new WeakMap<SqlExecutor, Reading>();

/** The exact existing stock Pattern transaction alone can capture its query
 * members. A normal recommendation, chart or standalone reader pays no cost. */
export function patternMembershipSignal(tx: SqlExecutor) {
  return readings.get(tx)?.signal;
}

export async function capturePatternMembership(
  tx: SqlExecutor,
  kind: PatternMembershipKind,
  binding: readonly ScopedEvidenceValue[],
  read: (
    key: string,
    signal: AbortSignal,
  ) => Promise<ScopedEvidenceGroup | undefined>,
  mutation?: ScopedRowPredicate | readonly ScopedRowPredicate[],
) {
  const active = readings.get(tx);
  if (!active || active.failed) return;
  const key = stableJson([kind, binding]);
  if (active.keys.has(key)) return;
  // Declare the group and its kind before executing the scoped member query.
  active.keys.add(key);
  active.kinds.add(kind);
  const kinds: readonly ScopedEvidenceMemberKind[] =
    kind === 'meal' ? ['meal_time'] : ['health_observation'];
  active.specs.push({ key, kinds });
  if (mutation)
    active.mutations.push(...('table' in mutation ? [mutation] : mutation));
  else active.mutationMissing = true;
  try {
    const group = await read(key, active.signal);
    if (!group || group.key !== key || readings.get(tx) !== active)
      active.failed = true;
    else active.groups.push(group);
  } catch {
    active.failed = true;
  }
}

/** Selected reader returns include maps of days and raw typed records. Give
 * every structural kind a tag instead of accidentally equating Maps to {}.
 * Unsupported objects cannot establish a scoped proof. */
function patternFacts(
  value: unknown,
  active = new Set<object>(),
): ScopedEvidenceValue {
  if (value === undefined) return ['absent'];
  if (value === null || typeof value === 'boolean' || typeof value === 'string')
    return ['scalar', value];
  if (typeof value === 'number' && Number.isFinite(value))
    return ['number', value];
  if (!value || typeof value !== 'object' || active.has(value))
    throw Error('Unproved Pattern projection.');
  active.add(value);
  try {
    if (Array.isArray(value)) {
      if (Object.keys(value).length !== value.length)
        throw Error('Unproved Pattern array.');
      return ['array', value.map(item => patternFacts(item, active))];
    }
    if (value instanceof Map) {
      const entries = [...value.entries()];
      if (!entries.every(([key]) => typeof key === 'string'))
        throw Error('Unproved Pattern map key.');
      return [
        'map',
        entries
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .map(([key, item]) => [key, patternFacts(item, active)]),
      ];
    }
    if (Object.getPrototypeOf(value) !== Object.prototype)
      throw Error('Unproved Pattern object.');
    return [
      'record',
      Object.keys(value)
        .sort()
        .map(key => [
          key,
          patternFacts((value as Record<string, unknown>)[key], active),
        ]),
    ];
  } finally {
    active.delete(value);
  }
}

export function beginPatternMembership(
  tx: SqlExecutor,
  signal: AbortSignal,
  selection: PatternScopedSelection,
) {
  if (readings.has(tx)) return;
  const selector = selection.selector();
  const active: Reading = {
    signal,
    specs: [],
    groups: [],
    kinds: new Set(),
    keys: new Set(),
    mutations: [],
    mutationMissing: false,
    failed: false,
  };
  readings.set(tx, active);
  return {
    rules(irrelevant: readonly string[] = []) {
      if (
        active.failed ||
        active.mutationMissing ||
        signal.aborted ||
        readings.get(tx) !== active
      )
        return;
      return composeScopedMutationRules(
        [
          ...active.mutations,
          ...scopedRecordMarkerPredicates(active.mutations),
        ],
        irrelevant,
      );
    },
    finish(
      owner: object,
      epoch: number,
      value: unknown,
      mutationWitness?: ScopedEvidenceMutationWitness,
    ) {
      if (
        active.failed ||
        signal.aborted ||
        readings.get(tx) !== active ||
        stableJson(selection.selector()) !== stableJson(selector) ||
        selection.required.length !== active.kinds.size ||
        !selection.required.every(kind => active.kinds.has(kind))
      )
        return;
      try {
        return createScopedEvidenceReceipt({
          owner,
          epoch,
          selector,
          expectedGroups: active.specs,
          groups: active.groups,
          facts: [patternFacts(value)],
          coverage: [selection.required, [...active.keys].sort()],
          ...(mutationWitness ? { mutationWitness } : {}),
        });
      } catch {
        return;
      }
    },
    dispose() {
      if (readings.get(tx) === active) readings.delete(tx);
    },
  };
}
