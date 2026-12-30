import { periodRecordKinds } from '@orot/storage';
import { dependencyIds, citesNamedSources } from './unloadedSources';
import { usableSourceEvidence } from './usableSourceEvidence';
import { defaultObservationEvidence } from './defaultObservationEvidence';
import type { PersonalCandidateMaterial } from './scopedPersonalCandidateReceipt';
import {
  scopedRowPredicate,
  type ScopedRowPredicate,
} from './healthContext/scopedMutationSql';

/** The original stock unloaded-source read admits a current history identity
 * or an actual imported HealthKit row naming that identity. It does not
 * disclose the text of those otherwise unloaded rows. */
export function unloadedPersonalSourceRules(
  material: PersonalCandidateMaterial,
): ScopedRowPredicate[] {
  const selection = material.selection;
  if (!selection.unloadedSources) return [];
  const loaded = new Set(
    [...selection.candidates, ...selection.dependencies].map(
      entry => entry.record.id,
    ),
  );
  const ids = dependencyIds(
    selection.candidates.filter(citesNamedSources),
  ).filter(id => !loaded.has(id));
  if (!ids.length) return [];
  const result: ScopedRowPredicate[] = [];
  for (const id of ids) {
    for (const [table, kind] of Object.entries(periodRecordKinds)) {
      const candidate = scopedRowPredicate({
        table,
        recordKind: kind,
        markerVisibility: 'source',
        parameters: [id],
        query: (row, current) => `SELECT 1 FROM ${row} r WHERE
          json_extract(r.payload_json,'$.provenance.origin')='imported'
          AND json_extract(r.payload_json,'$.provenance.source.system')='healthkit'
          AND EXISTS (SELECT 1 FROM json_each(r.payload_json,'$.provenance.sourceRecordIds') named WHERE named.value=?)
          ${current ? usableSourceEvidence(kind) : defaultObservationEvidence(kind)}`,
      });
      result.push({
        ...candidate,
        matches: () => '0',
        updates: () => '0',
        membership: [candidate.matches],
      });
    }
    const presence = (alias: string, bind: (i: number) => string) =>
      `${alias}.id=${bind(0)} AND NOT EXISTS (SELECT 1 FROM main.manual_history_entries successor WHERE successor.supersedes_id=${alias}.id)`;
    const successor = (alias: string, bind: (i: number) => string) =>
      `${alias}.supersedes_id=${bind(0)}`;
    result.push({
      table: 'manual_history_entries',
      parameters: [id],
      matches: () => '0',
      potential: presence,
      updates: () => '0',
      membership: [presence, successor],
    });
  }
  return result;
}
