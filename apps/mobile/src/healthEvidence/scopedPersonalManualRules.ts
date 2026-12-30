import { localConversationMemoryIdPrefix } from '@orot/storage';
import type { EvidenceCandidateScope } from './evidenceCandidateScope';
import {
  manualHistoryCandidateDates,
  manualHistoryCandidateTerms,
} from './manualHistoryCandidates';
import {
  scopedRowPredicate,
  type ScopedRowPredicate,
} from './healthContext/scopedMutationSql';

const columns = [
  'id',
  'entry_kind',
  'effective_date',
  'date_known',
  'recorded_at',
  'ingested_at',
  'supersedes_id',
  'payload_json',
] as const;

export function personalManualHistoryRules(
  query: string,
  scope?: EvidenceCandidateScope,
) {
  if (
    scope?.selection === 'health_overview' ||
    scope?.selection === 'medical_documents'
  )
    return [];
  const dates = manualHistoryCandidateDates(scope);
  const exactIds = scope?.sourceIds;
  const range =
    [
      ...(dates.dateStatus ? ['entry.date_known = 1'] : []),
      ...(dates.effectiveDateFrom ? ['entry.effective_date >= ?'] : []),
      ...(dates.effectiveDateThrough ? ['entry.effective_date <= ?'] : []),
    ].join(' AND ') || '1=1';
  const terms =
    scope?.localDays && !exactIds ? manualHistoryCandidateTerms(query) : [];
  const unknown =
    exactIds && scope?.localDays
      ? 'entry.date_known=0'
      : terms.length
        ? `(entry.date_known=0 AND (${terms.map(() => "(lower(json_extract(entry.payload_json,'$.title')) LIKE ? ESCAPE '!' OR lower(json_extract(entry.payload_json,'$.details')) LIKE ? ESCAPE '!')").join(' OR ')}))`
        : '0';
  const parameters = [
    localConversationMemoryIdPrefix.length,
    localConversationMemoryIdPrefix,
    ...(exactIds ? [JSON.stringify(exactIds)] : []),
    ...(dates.effectiveDateFrom ? [dates.effectiveDateFrom] : []),
    ...(dates.effectiveDateThrough ? [dates.effectiveDateThrough] : []),
    ...terms.flatMap(term => {
      const pattern = '%' + term.toLowerCase().replace(/[!%_]/g, '!$&') + '%';
      return [pattern, pattern];
    }),
  ];
  const candidate = (source: string, includeCurrent: boolean) =>
    `SELECT 1 FROM ${source} entry WHERE substr(entry.id,1,?)<>?
    ${exactIds ? 'AND entry.id IN (SELECT value FROM json_each(?))' : ''}
    ${includeCurrent ? 'AND NOT EXISTS (SELECT 1 FROM manual_history_entries successor WHERE successor.supersedes_id=entry.id)' : ''}
    AND ((${range}) OR ${unknown})`;
  const direct = scopedRowPredicate({
    table: 'manual_history_entries',
    columns,
    exactProjection: true,
    parameters,
    query: candidate,
  });
  // A correction can retire the actual older entry even if the new row's
  // date falls outside the requested lane. No disclosure of the successor.
  const successor: ScopedRowPredicate = {
    table: 'manual_history_entries',
    parameters,
    matches: (alias, bind) =>
      `EXISTS (SELECT 1 FROM main.manual_history_entries prior_entry
        WHERE prior_entry.id=${alias}.supersedes_id AND (${direct.potential('prior_entry', bind)}))`,
    potential: (alias, bind) =>
      `EXISTS (SELECT 1 FROM main.manual_history_entries prior_entry
        WHERE prior_entry.id=${alias}.supersedes_id AND (${direct.potential('prior_entry', bind)}))`,
    updates: (old, next, bind) =>
      `(${old}.supersedes_id IS NOT ${next}.supersedes_id OR ${old}.id IS NOT ${next}.id) AND (
        EXISTS (SELECT 1 FROM main.manual_history_entries prior_entry WHERE prior_entry.id IN (${old}.supersedes_id,${next}.supersedes_id) AND (${direct.potential('prior_entry', bind)})))`,
  };
  return [direct, successor];
}
