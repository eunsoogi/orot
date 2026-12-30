import type { SqlExecutor, SqlResult } from '@orot/storage';
import {
  meta,
  scopes,
  sameCounter,
  type ScopedMutationRule,
} from './scopedMutationControl';

import {
  generationTable,
  generationAudit,
  proveScopedGenerationEvents,
} from './scopedHealthGenerationWitness';
import {
  recentCounterTable,
  recentCounterAudit,
  proveScopedRecentCatalog,
} from './scopedRecentCatalogMutationWitness';
import {
  journalCounterTable,
  journalCounterAudit,
  proveScopedJournal,
} from './scopedJournalMutationWitness';
import {
  armDerivedCounter,
  sampleDerivedCounter,
  derivedCounterCurrent,
  type DerivedCounter,
} from './scopedDerivedMutationCounter';
import {
  agentMemoryTapCounterTable,
  agentMemoryTapCounterAudit,
  proveScopedAgentMemoryTap,
} from './scopedRecentAgentMemoryTapWitness';
export async function sample(tx: SqlExecutor, id: number) {
  const { rows } = await tx.execute(
    `SELECT total_changes() AS local, schema_version, data_version, accounted,touched,unknown
      FROM pragma_schema_version CROSS JOIN pragma_data_version CROSS JOIN temp.${meta}
      JOIN temp.${scopes} ON id=?`,
    [id],
  );
  const row = rows[0];
  if (rows.length !== 1 || !row) return;
  const {
    local,
    schema_version: schema,
    data_version: data,
    accounted,
    touched,
    unknown,
  } = row;
  if (
    !sameCounter(local) ||
    !sameCounter(schema) ||
    !sameCounter(data) ||
    !sameCounter(accounted) ||
    (touched !== 0 && touched !== 1) ||
    (unknown !== 0 && unknown !== 1)
  )
    return;
  return { local, schema, data, accounted, touched, unknown };
}

export const scopedDerivedTables = [
  generationAudit,
  recentCounterAudit,
  journalCounterAudit,
  agentMemoryTapCounterAudit,
];
export async function prepareScopedDerivedCounters(
  tx: SqlExecutor,
  rules: readonly ScopedMutationRule[],
) {
  const counters: DerivedCounter[] = [];
  for (const rule of rules) {
    const prove =
      rule.table === generationTable && rule.kind === 'health-generation'
        ? proveScopedGenerationEvents
        : rule.table === recentCounterTable && rule.kind === 'recent-catalog'
          ? proveScopedRecentCatalog
          : rule.table === journalCounterTable && rule.kind === 'journal-epoch'
            ? proveScopedJournal
            : rule.table === agentMemoryTapCounterTable &&
                rule.kind === 'agent-memory-recent-tap'
              ? proveScopedAgentMemoryTap
              : undefined;
    if (!prove) {
      if (
        rule.table === generationTable ||
        rule.table === recentCounterTable ||
        rule.table === journalCounterTable ||
        rule.table === agentMemoryTapCounterTable
      )
        return;
      continue;
    }
    const spec = await prove(tx);
    if (!spec) return;
    counters.push(spec);
  }
  return counters;
}
export async function armScopedDerivedCounters(
  run: (sql: string) => Promise<SqlResult>,
  tx: SqlExecutor,
  counters: readonly DerivedCounter[],
) {
  const initial: { spec: DerivedCounter; values: number[] }[] = [];
  for (const spec of counters) {
    await armDerivedCounter(run, spec);
    const values = await sampleDerivedCounter(tx, spec);
    if (!values) return;
    initial.push({ spec, values });
  }
  return initial;
}
export async function scopedDerivedCountersCurrent(
  tx: SqlExecutor,
  initial: NonNullable<Awaited<ReturnType<typeof armScopedDerivedCounters>>>,
) {
  for (const { spec, values } of initial)
    if (!(await derivedCounterCurrent(tx, spec, values))) return false;
  return true;
}
