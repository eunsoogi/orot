import type { SqlExecutor } from '@orot/storage';
import { registerScopedValidationStamp } from './scopedValidationSettlement';
import {
  proveScopedEvidenceCurrent,
  type ScopedEvidenceReceipt,
  type ScopedEvidenceStatus,
} from './scopedEvidenceProof';
import type { HealthContextReport } from './types';
import type { ScopedHealthRun } from './scopedHealthRun';

type LiveProof = Readonly<{
  run: ScopedHealthRun;
  readCurrent(
    signal: AbortSignal,
    transaction?: SqlExecutor,
  ): Promise<{
    status: ScopedEvidenceStatus;
    report?: HealthContextReport;
    current?: () => boolean;
    commitCurrent?: () => boolean;
  }>;
}>;
const proofs = new WeakMap<HealthContextReport, LiveProof>();
export const scopedHealthLiveProof = (report: HealthContextReport) =>
  proofs.get(report);
export function retireScopedHealthLiveProof(report: HealthContextReport) {
  proofs.delete(report);
}

export function registerScopedHealthLiveProof(input: {
  report: HealthContextReport;
  receipt: ScopedEvidenceReceipt;
  run: ScopedHealthRun;
  isCurrent(): boolean;
  owner(): object | undefined;
  settledEpoch(): number | undefined;
  waitForSettlement(signal: AbortSignal): Promise<boolean>;
  transactionEpoch(tx: SqlExecutor): number | undefined;
  protectedDataAvailable(): Promise<boolean>;
  reread(
    signal: AbortSignal,
    transaction?: SqlExecutor,
    epoch?: number,
  ): Promise<
    { report: HealthContextReport; receipt: ScopedEvidenceReceipt } | undefined
  >;
}) {
  const proof: LiveProof = {
    run: input.run,
    async readCurrent(signal, transaction) {
      let latest: HealthContextReport | undefined;
      const owner = input.owner();
      let epoch: number | undefined;
      let ownsWitness = false;
      const protection = input.run.nativeProtection();
      const epochNow = () =>
        transaction
          ? input.transactionEpoch(transaction)
          : input.settledEpoch();
      const commitCurrent = () =>
        input.run.current() &&
        input.isCurrent() &&
        !signal.aborted &&
        !!protection &&
        !protection.signal.aborted &&
        owner !== undefined &&
        input.owner() === owner;
      const current = () =>
        commitCurrent() && epoch !== undefined && epochNow() === epoch;
      const status = await proveScopedEvidenceCurrent({
        receipt: input.receipt,
        signal,
        isCurrent: () => input.run.current() && input.isCurrent(),
        owner: input.owner,
        settledEpoch: epochNow,
        ...(transaction
          ? { transaction, requireFreshRead: true as const }
          : { waitForSettlement: input.waitForSettlement }),
        onCurrent: value => {
          epoch = value;
        },
        onWitnessCurrent: () => {
          ownsWitness = true;
        },
        protectedDataAvailable: input.protectedDataAvailable,
        async read(currentSignal) {
          const value = await input.reread(
            currentSignal,
            transaction,
            epochNow(),
          );
          latest = value?.report;
          return value?.receipt;
        },
      });
      if (status !== 'current') return { status };
      if (!current()) return { status: 'unavailable' };
      if (
        !transaction &&
        owner !== undefined &&
        epoch !== undefined &&
        ownsWitness
      )
        registerScopedValidationStamp(current, {
          owner,
          epoch,
          signal,
          live: commitCurrent,
          settledEpoch: input.settledEpoch,
          waitForSettlement: input.waitForSettlement,
        });
      return { status, report: latest ?? input.report, current, commitCurrent };
    },
  };
  proofs.set(input.report, proof);
}
