import type { SqlDatabase } from '@orot/storage';
import { hasMemoryOnlyTempStore } from '../../storage/memoryOnlyTempStore';
import { ownedScopedRecordEpoch } from '../../storage/scopedMutationControl';
import { createScopedRecordMutationWitness } from '../../storage/scopedRecordMutationWitness';
import type { HealthContextCalendarScope } from './calendarReadScope';
import { calculateGenerationCheckedReports } from './reportTransaction';
import { ScopedHealthMembers } from './scopedHealthMembers';
import { scopedHealthMutationRules } from './scopedHealthMutationRules';
import { scopedHealthReadBatch } from './scopedHealthReadBatch';
import { scopedHealthReportReceipt } from './scopedHealthReportReceipt';
import type { OwnedScopedEvidenceWitness } from './scopedEvidenceWitnessAdmission';
import type { HealthContextTrace } from './trace';
import type {
  HealthContextReport,
  HealthContextTopic,
  HealthContextWindow,
} from './types';

type IssuedScopedHealthContext = Readonly<{
  reports: readonly HealthContextReport[];
  witness: OwnedScopedEvidenceWitness;
}>;

/** Arm the event witness and read the period inside one exclusive native
 * transaction. No other writer can run between the two, so an ordinary sync
 * never forces this read to start over. A write that commits afterwards is
 * judged by the witness: one inside the selected scope retires the evidence,
 * any other one leaves it current.
 *
 * Undefined means this connection cannot supply a witness. The caller then
 * keeps the ordinary strict reader. A failed read is never relaxed. */
export async function readIssuedScopedHealthContext(input: {
  database: SqlDatabase;
  owner: object;
  window: HealthContextWindow;
  requested: readonly HealthContextTopic[];
  signal: AbortSignal;
  /** Aborted by cancellation, run retirement and protected data loss. */
  readSignal: AbortSignal;
  trace?: HealthContextTrace;
  calendar?: HealthContextCalendarScope;
  /** This exact read may still publish. */
  live(): boolean;
  /** The witness outlives the read, but never its original run. */
  witnessCurrent(): boolean;
}): Promise<IssuedScopedHealthContext | undefined> {
  const { database, owner, window, requested, signal, live } = input;
  // Held outside the callback because COMMIT itself can still fail.
  const armed: { witness?: OwnedScopedEvidenceWitness } = {};
  let issued: IssuedScopedHealthContext | undefined;
  let reading = false;
  try {
    await database.transaction(async tx => {
      const epoch = ownedScopedRecordEpoch(tx, owner);
      if (!live() || epoch === undefined || !(await hasMemoryOnlyTempStore(tx)))
        return;
      const { days, take, publish } = scopedHealthReadBatch({
        window,
        requested,
        signal,
        trace: input.trace,
        calendar: input.calendar,
        owner,
        epoch,
        live,
      });
      const rules = await scopedHealthMutationRules(
        tx,
        requested,
        window,
        days,
      );
      if (!rules || !live()) return;
      const witness = await createScopedRecordMutationWitness(
        database,
        tx,
        rules,
        input.witnessCurrent,
      );
      if (!witness) return;
      armed.witness = witness;
      reading = true;
      const members = new ScopedHealthMembers(input.readSignal);
      const raw = await calculateGenerationCheckedReports(
        tx,
        owned => take(owned, members),
        signal,
      );
      const reports = publish(raw, members, witness);
      const status = await witness.current({
        signal,
        fromEpoch: epoch,
        toEpoch: epoch,
        transaction: tx,
      });
      // A bounded or unsupported report has no complete receipt to protect.
      if (
        status === 'current' &&
        reports.every(report => scopedHealthReportReceipt(report))
      )
        issued = { reports, witness };
    });
  } catch (error) {
    issued = undefined;
    // Only optional witness setup may fall back. The transaction has already
    // rolled its TEMP metadata back.
    if (reading) throw error;
  } finally {
    if (!issued) await armed.witness?.dispose().catch(() => undefined);
  }
  return issued;
}
