import type { SqlDatabase } from '@orot/storage';
import {
  protectedDatabaseOwnerIdentity,
  settledRecordMutation,
  awaitIndependentReadSettlementResult,
} from '../../storage/protectedReadEpoch';
import {
  registerScopedHealthLiveProof,
  scopedHealthLiveProof,
} from './scopedHealthLiveProof';
import type { HealthContextReport } from './types';
import type { SqlExecutor } from '@orot/storage';
import { hasMemoryOnlyTempStore } from '../../storage/memoryOnlyTempStore';
import { ownedScopedRecordEpoch } from '../../storage/scopedMutationControl';
import { calculateGenerationCheckedReports } from './reportTransaction';
import { scopedHealthReadBatch } from './scopedHealthReadBatch';
import { scopedHealthReportReceipt } from './scopedHealthReportReceipt';
import { ScopedHealthMembers } from './scopedHealthMembers';
import type { OwnedScopedEvidenceWitness } from './scopedEvidenceWitnessAdmission';
import type { ScopedHealthRun } from './scopedHealthRun';
import type { HealthContextTopic, HealthContextWindow } from './types';
import type { HealthContextCalendarScope } from './calendarReadScope';

/** Re-read the same fixed stock selector after a writer has borrowed its
 * actual native-owned transaction. Never start a nested reader or rearm. */
export async function readScopedHealthWriterProof(input: {
  tx: SqlExecutor;
  owner: object;
  epoch: number;
  window: HealthContextWindow;
  topic: HealthContextTopic;
  run: ScopedHealthRun;
  witness: OwnedScopedEvidenceWitness;
  calendar?: HealthContextCalendarScope;
  signal: AbortSignal;
  current(): boolean;
}) {
  const {
    tx,
    owner,
    epoch,
    window,
    topic,
    run,
    witness,
    calendar,
    signal,
    current,
  } = input;
  const protection = run.nativeProtection();
  if (
    !protection ||
    signal.aborted ||
    !current() ||
    ownedScopedRecordEpoch(tx, owner) !== epoch ||
    !(await protection.available()) ||
    !(await hasMemoryOnlyTempStore(tx).catch(() => false))
  )
    return;
  const pending = new AbortController();
  const cancel = () => pending.abort();
  const live = () =>
    current() &&
    !signal.aborted &&
    !pending.signal.aborted &&
    !protection.signal.aborted &&
    ownedScopedRecordEpoch(tx, owner) === epoch;
  signal.addEventListener('abort', cancel, { once: true });
  protection.signal.addEventListener('abort', cancel, { once: true });
  try {
    if (!live()) return;
    const requested = [topic];
    const { take, publish } = scopedHealthReadBatch({
      window,
      requested,
      signal,
      calendar,
      owner,
      epoch,
      live,
    });
    const members = new ScopedHealthMembers(pending.signal);
    const raw = await calculateGenerationCheckedReports(
      tx,
      owned => take(owned, members),
      signal,
    );
    if (!live() || !(await protection.available()) || !live()) return;
    const [report] = publish(raw, members, witness);
    const receipt = report && scopedHealthReportReceipt(report);
    return report && receipt ? { report, receipt } : undefined;
  } finally {
    signal.removeEventListener('abort', cancel);
    protection.signal.removeEventListener('abort', cancel);
  }
}

export function registerStockScopedHealthProofs(input: {
  reports: readonly HealthContextReport[];
  requested: readonly HealthContextTopic[];
  run: ScopedHealthRun;
  database: SqlDatabase;
  owner: object;
  window: HealthContextWindow;
  witness: OwnedScopedEvidenceWitness;
  calendar?: HealthContextCalendarScope;
  current(): boolean;
  available(): Promise<boolean>;
  reread(
    topic: HealthContextTopic,
    signal: AbortSignal,
  ): Promise<HealthContextReport | undefined>;
}) {
  const {
    reports,
    requested,
    run,
    database,
    owner,
    window,
    witness,
    calendar,
    current,
    available,
  } = input;
  for (const [index, topic] of requested.entries()) {
    const report = reports[index]!;
    registerScopedHealthLiveProof({
      report,
      receipt: scopedHealthReportReceipt(report)!,
      run,
      isCurrent: current,
      owner: () => protectedDatabaseOwnerIdentity(database),
      settledEpoch: () => settledRecordMutation(database),
      transactionEpoch: tx => ownedScopedRecordEpoch(tx, owner),
      waitForSettlement: async signal =>
        (await awaitIndependentReadSettlementResult(
          database,
          undefined,
          signal,
        )) === 'settled',
      protectedDataAvailable: available,
      async reread(checkSignal, transaction, epochNow) {
        if (transaction) {
          if (epochNow === undefined) return;
          return readScopedHealthWriterProof({
            tx: transaction,
            owner,
            epoch: epochNow,
            window,
            topic,
            run,
            witness,
            calendar,
            signal: checkSignal,
            current,
          });
        }
        const fresh = await input.reread(topic, checkSignal);
        const receipt = fresh && scopedHealthReportReceipt(fresh);
        return fresh && receipt ? { report: fresh, receipt } : undefined;
      },
    });
    const proof = scopedHealthLiveProof(report);
    run.trackRead(
      proof &&
        (async tx => {
          const checked = await proof.readCurrent(run.signal, tx);
          return checked.status === 'current' && checked.current?.() === true;
        }),
    );
  }
}
