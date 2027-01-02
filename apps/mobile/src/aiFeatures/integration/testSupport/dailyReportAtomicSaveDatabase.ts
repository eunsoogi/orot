import type { ExecutionConsentPort } from '@orot/agent-runtime';
import type { SqlDatabase } from '@orot/storage';
import { createDailyReportService } from '../dailyReportService';
import type { OnDeviceSelectionWitness } from '../provider';
import type { calendarFixture } from './dailyReportCalendarTestFixture';
import {
  reportObservation,
  reportProvider,
  selectedReportProvider,
} from './dailyReportFailureStageFixtures';

export function atomicReportService(
  database: SqlDatabase,
  model: ReturnType<typeof reportProvider>,
  runId: string,
  remote: boolean,
  authorize: () => Promise<'authorized' | 'renewal_required'>,
  calendar?: ReturnType<typeof calendarFixture>,
  witness?: OnDeviceSelectionWitness,
  liveConsent?: Omit<ExecutionConsentPort, 'authorize'>,
) {
  return createDailyReportService({
    database,
    ...(calendar ? { calendarReader: calendar.read } : {}),
    now: () => '2035-01-01T12:00:00Z',
    createRunId: () => runId,
    resolveSelected: async () => ({
      ...selectedReportProvider(model, remote),
      ...(witness ? { onDeviceSelectionWitness: witness } : {}),
    }),
    consent: { authorize, ...liveConsent },
  });
}

/** Runs `change` once after the reply arrived, right before the next write. */
export function changeBeforeReportSave(
  underlying: SqlDatabase,
  change: () => Promise<unknown>,
) {
  let replied = false;
  let changed = false;
  const database: SqlDatabase = {
    execute: (sql, args) => underlying.execute(sql, args),
    async transaction(operation) {
      if (replied && !changed) {
        changed = true;
        await change();
      }
      return underlying.transaction(operation);
    },
  };
  return {
    database,
    replied() {
      replied = true;
    },
    changed: () => changed,
  };
}

export const outside = (id: string) => ({
  ...reportObservation,
  id,
  effectiveAt: '2035-01-02T01:00:00Z',
  recordedAt: '2035-01-02T01:00:00Z',
  ingestedAt: '2035-01-02T01:00:00Z',
});
export const edited = {
  ...reportObservation,
  value: { kind: 'quantity' as const, amount: 92, unit: 'count/min' },
};

/** Read the active pointer and candidate row directly from the test database. */
export async function readAtomicReportPersistence(
  database: SqlDatabase,
  candidate: string,
) {
  const heads = (
    await database.execute('SELECT active_run_id FROM daily_report_heads')
  ).rows;
  const row = (
    await database.execute('SELECT id FROM symptom_summary_runs WHERE id = ?', [
      candidate,
    ])
  ).rows;
  return { heads, row };
}
