import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import type { ConversationHistoryPresentation as Row } from './conversationArchivePresentationRow';
import {
  archivedHealthSummaryOwner,
  readArchivedHealthSummaryPresentation,
} from './archivedHealthSummaryPresentation';
import {
  activeDailyBodyAdmission,
  savedBodyMarked,
  savedBodySourceReceipt,
} from './savedReportBodyAdmission';
import { historicalDailyBodyAdmitted } from './dailyReportHistoricalBodyQuery';
import { t } from '../i18n';
import { decodeSavedDailyReport } from './dailyReportSavedDecode';

type Owned = { value: Record<string, unknown>; row: Row; modern: boolean };
type Project<T> = (
  id: string,
  value: Record<string, unknown> | undefined,
  row: Row,
) => T | null;

/** An exact stored report's fresh history projection has the same display admission
 * as Records. A missing legacy original proves nothing about independent answer text. */
async function unavailableDailyArchiveRows(
  tx: SqlExecutor,
  rows: readonly Owned[],
) {
  const selected = rows.flatMap(({ row, modern }) =>
    row.status === 'complete' && row.dailyReport
      ? [{ id: row.id, reference: row.dailyReport, modern }]
      : [],
  );
  if (!selected.length) return [];
  // A completed modern request proved its selected report when saved. Old
  // archived answers without that proof need positive original identity or a
  // durable retirement mark before we treat their report text as unavailable.
  const tables = new Set(
    (
      await tx.execute("SELECT name FROM sqlite_master WHERE type='table'")
    ).rows.map(row => row.name),
  );
  const wanted = JSON.stringify([
    ...new Set(selected.map(item => item.reference.runId)),
  ]);
  const { rows: identities } = await tx.execute(
    `SELECT pins.value AS run_id,
      ${tables.has('daily_report_revisions') ? 'EXISTS(SELECT 1 FROM daily_report_revisions d WHERE d.run_id=pins.value)' : '0'} AS known,
      ${tables.has('symptom_summary_runs') ? 'EXISTS(SELECT 1 FROM symptom_summary_runs kept WHERE kept.id=pins.value)' : '0'} AS body_exists,
      ${tables.has('conversation_invalid_summaries') ? 'EXISTS(SELECT 1 FROM conversation_invalid_summaries i WHERE i.id=pins.value)' : '0'} AS marked
      FROM json_each(?) pins`,
    [wanted],
  );
  const exact = selected.filter(
    ({ reference, modern }) =>
      modern ||
      identities.some(
        row =>
          row.run_id === reference.runId &&
          (row.known === 1 || row.body_exists === 1 || row.marked === 1),
      ),
  );
  if (!exact.length) return [];
  if (
    ![
      'symptom_summary_runs',
      'daily_report_revisions',
      'daily_report_heads',
    ].every(name => tables.has(name))
  )
    return exact.map(item => item.id);
  const active = activeDailyBodyAdmission({
    identity: 'd.identity_key',
    display: tables.has('summary_period_policy'),
    marked: tables.has('conversation_invalid_summaries')
      ? savedBodyMarked
      : '1',
    receipt: tables.has('saved_report_source_edits')
      ? savedBodySourceReceipt
      : '0',
  });
  const historical = [
    'saved_report_source_edits',
    'daily_report_historical_bodies',
    'health_context_generation',
    'generated_summary_catalog_revisions',
    'conversation_invalid_summaries',
    'summary_period_policy',
  ].every(name => tables.has(name))
    ? `(${historicalDailyBodyAdmitted()})`
    : '0';
  const { rows: known } = await tx.execute(
    `SELECT r.id,r.result_json,d.revision,d.identity_key, CASE WHEN EXISTS (SELECT 1 FROM daily_report_heads h WHERE h.active_run_id=d.run_id AND h.deleted=0 AND h.identity_key=d.identity_key AND h.revision=d.revision) THEN ${active} ELSE ${historical} END AS admitted
    FROM symptom_summary_runs r JOIN daily_report_revisions d ON d.run_id=r.id JOIN json_each(?) pins ON pins.value=r.id`,
    [JSON.stringify([...new Set(exact.map(item => item.reference.runId))])],
  );
  return exact
    .filter(({ reference }) => {
      const row = known.find(
        candidateRow =>
          candidateRow.id === reference.runId &&
          candidateRow.revision === reference.revision &&
          candidateRow.identity_key === reference.identity.key,
      );
      if (!row || row.admitted !== 1 || typeof row.result_json !== 'string')
        return true;
      // This is the same exact display decoder as the original report reader,
      // not a new source-admission or model authority.
      try {
        return !decodeSavedDailyReport(
          JSON.parse(row.result_json),
          row.identity_key,
        );
      } catch {
        return true;
      }
    })
    .map(item => item.id);
}

/** Move the existing archive enrichment to the common saved-report read owner.
 * Omit report prose and source metadata only for a positively unavailable exact original. */
export function createSavedReportArchiveAdmission() {
  const owners = new Map<string, Owned>();
  return {
    add(id: string, value: Record<string, unknown>, row: Row, modern: boolean) {
      if (
        archivedHealthSummaryOwner(id, value) ||
        (row.status === 'complete' && row.dailyReport)
      )
        owners.set(id, { value, row, modern });
    },
    async reconcile<T>(
      tx: SqlExecutor,
      pending: Map<string, T>,
      project: Project<T>,
      database: SqlDatabase,
    ) {
      const selected = [...owners].filter(([id]) => pending.has(id));
      if (!selected.length) return;
      const unavailable = new Set(
        await unavailableDailyArchiveRows(
          tx,
          selected.map(([, item]) => item),
        ),
      );
      const summaries = await readArchivedHealthSummaryPresentation(
        tx,
        selected.flatMap(([id, item]) => {
          const owner = archivedHealthSummaryOwner(id, item.value);
          return owner ? [{ ...owner, modern: item.modern }] : [];
        }),
        database,
        unavailable,
      );
      for (const [id, item] of selected) {
        if (item.row.status !== 'complete') continue;
        const summary = summaries.get(id);
        const denied = unavailable.has(id);
        const row: Row | undefined = denied
          ? {
              id: item.row.id,
              sessionId: item.row.sessionId,
              createdAt: item.row.createdAt,
              question: item.row.question,
              status: 'complete',
              answer: t('ragConversation.conversation.historyUnavailable'),
              historyUnavailable: true,
            }
          : summary
            ? { ...item.row, healthSummary: summary }
            : undefined;
        if (!row) continue;
        const projected = project(id, denied ? undefined : item.value, row);
        if (projected !== null) pending.set(id, projected);
        else if (denied) pending.delete(id);
      }
    },
  };
}
