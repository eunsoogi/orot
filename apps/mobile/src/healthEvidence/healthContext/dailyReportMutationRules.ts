import { stableJson } from '../../aiFeatures/integration/evidenceUtils';
import { STORAGE_TABLES, type SqlExecutor } from '@orot/storage';
import type { RecordKind } from '@orot/storage';
import type { ScopedMutationRule } from '../../storage/scopedRecordMutationWitness';
import { scopedIndependentRagIndexTables } from '../../storage/scopedRagIndexRules';
import {
  composeScopedMutationRules,
  type ScopedRowPredicate,
} from './scopedMutationSql';
import { scopedRecordMarkerPredicates } from './scopedRecordMarkerPredicates';
import {
  dailyReadMutationPredicate,
  dailyTranscriptFamilyPredicate,
} from './dailyReportMutationRulePredicates';
import { dailyIdentityPredicates } from './dailyReportParentMutationPredicates';
import {
  scopedStockAdditionalMutationRules,
  scopedIndependentConversationMetadataTables,
} from './scopedStockAdditionalMutationRules';
import type { DailySnapshotMembership } from './dailyReportSourceMembership';

/** Build once from an exact prepass. The caller must complete a new positive
 * native read after arming the same evidence owner, and compare the complete
 * stock scope/result before any dispatch. These are predicates, not a receipt. */
export function prepareDailyMutationRules() {
  const predicates: ScopedRowPredicate[] = [];
  const declarations: unknown[] = [];
  const retained: { kind: RecordKind; id: string }[] = [];
  const parents = new Set<string>();
  let sealed = false;
  const mutable = () => {
    if (sealed) throw new Error('Daily scope collection retired.');
  };
  const capture: DailySnapshotMembership = {
    read(read) {
      mutable();
      predicates.push(dailyReadMutationPredicate(read));
      declarations.push(['read', read]);
    },
    transcriptFamilies(...args) {
      mutable();
      predicates.push(dailyTranscriptFamilyPredicate(...args));
      declarations.push(['family', ...args]);
    },
    retainedRows(rows) {
      mutable();
      retained.push(...rows);
    },
    parentIds(ids) {
      mutable();
      ids.forEach(id => parents.add(id));
    },
  };
  const seal = (): readonly ScopedMutationRule[] => {
    mutable();
    sealed = true;
    const identities = dailyIdentityPredicates(retained, [...parents]);
    const readRows = [...predicates, ...identities];
    const markerRules = scopedRecordMarkerPredicates(readRows);
    // This snapshot never reads cached quantity projections. Their raw
    // observation/source owners remain relevant. The global generation table
    // uses the shared derived-event accounting rule: arbitrary direct writes
    // cannot stand for stock trigger changes.
    const derived = [
      'health_quantity_days',
      'health_quantity_day_totals',
      'health_quantity_day_heart',
    ];
    const irrelevant = [...derived];
    // Even if a cohort had no candidates, the stock table may be an exact
    // provenance owner. Absent explicit parent IDs, no direct content from
    // those otherwise unused tables enters this snapshot. Known row writes
    // remain scoped. Other table policy is intentionally left to the common
    // receipt owner; undeclared events remain unknown.
    const relevant = new Set(
      [...readRows, ...markerRules].map(row => row.table),
    );
    for (const table of Object.values(STORAGE_TABLES).map(value => value.table))
      if (!relevant.has(table)) irrelevant.push(table);
    return composeScopedMutationRules(
      [...readRows, ...markerRules],
      irrelevant,
    );
  };
  return {
    capture,
    seal,
    identity: () => stableJson([declarations, retained, [...parents]]),
  };
}

/** One positive native installed-schema census and exact stock counter rules.
 * Only this Daily snapshot's independent metadata are listed; warm claim,
 * request consent, linked evidence and recovery retain their separate owners. */
export async function dailyNativeMutationRules(
  tx: SqlExecutor,
  rules: readonly ScopedMutationRule[],
  warmMetadata: boolean,
) {
  const relevant = rules.filter(rule => rule.kind === 'relevant');
  const independent = [
    ...rules.filter(rule => rule.kind === 'irrelevant').map(rule => rule.table),
    ...scopedIndependentConversationMetadataTables,
    ...scopedIndependentRagIndexTables,
    ...(warmMetadata
      ? ['daily_report_warm_checkpoints', 'conversation_requests']
      : []),
  ];
  const additional = await scopedStockAdditionalMutationRules(
    tx,
    relevant,
    independent,
    true,
  );
  return additional ? [...relevant, ...additional] : undefined;
}
