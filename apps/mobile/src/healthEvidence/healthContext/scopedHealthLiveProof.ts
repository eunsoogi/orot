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
    /** Nothing at all has committed since this proof. */
    current?: () => boolean;
    /** The original owner, run and protection still hold. A later commit is
     * for the event witness to judge, not a reason to reject this read. */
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
  /** One exclusive transaction of the same native owner. */
  borrow(operation: (tx: SqlExecutor) => Promise<void>): Promise<void>;
  transactionEpoch(tx: SqlExecutor): number | undefined;
  protectedDataAvailable(): Promise<boolean>;
  reread(
    signal: AbortSignal,
    transaction: SqlExecutor,
    epoch: number,
  ): Promise<
    { report: HealthContextReport; receipt: ScopedEvidenceReceipt } | undefined
  >;
}) {
  const live = (signal: AbortSignal, owner: object | undefined) => {
    const protection = input.run.nativeProtection();
    return (
      input.run.current() &&
      input.isCurrent() &&
      !signal.aborted &&
      !!protection &&
      !protection.signal.aborted &&
      owner !== undefined &&
      input.owner() === owner
    );
  };
  /** Every step runs in one transaction, so no other writer can move the
   * epoch between the event witness check and the reread it certifies. */
  const prove = async (
    signal: AbortSignal,
    transaction: SqlExecutor,
    fresh: boolean,
  ) => {
    let latest: HealthContextReport | undefined;
    let epoch: number | undefined;
    const owner = input.owner();
    const epochNow = () => input.transactionEpoch(transaction);
    const status = await proveScopedEvidenceCurrent({
      receipt: input.receipt,
      signal,
      isCurrent: () => input.run.current() && input.isCurrent(),
      owner: input.owner,
      settledEpoch: epochNow,
      transaction,
      ...(fresh ? { requireFreshRead: true as const } : {}),
      onCurrent: value => {
        epoch = value;
      },
      protectedDataAvailable: input.protectedDataAvailable,
      async read(currentSignal) {
        const now = epochNow();
        if (now === undefined) return;
        const value = await input.reread(currentSignal, transaction, now);
        latest = value?.report;
        return value?.receipt;
      },
    });
    const commitCurrent = () => live(signal, owner);
    const current = () =>
      commitCurrent() && epoch !== undefined && epochNow() === epoch;
    if (status !== 'current') return { status } as const;
    if (!current()) return { status: 'unavailable' } as const;
    return {
      status,
      owner: owner!,
      epoch: epoch!,
      report: latest ?? input.report,
      current,
      commitCurrent,
    } as const;
  };
  const proof: LiveProof = {
    run: input.run,
    async readCurrent(signal, transaction) {
      if (transaction) return prove(signal, transaction, true);
      let proved: Awaited<ReturnType<typeof prove>> | undefined;
      try {
        await input.borrow(async tx => {
          proved = await prove(signal, tx, false);
        });
      } catch {
        return { status: signal.aborted ? 'cancelled' : 'unavailable' };
      }
      if (proved?.status !== 'current')
        return { status: proved?.status ?? 'unavailable' };
      const { status, owner, epoch, report, commitCurrent } = proved;
      const current = () => commitCurrent() && input.settledEpoch() === epoch;
      registerScopedValidationStamp(current, {
        owner,
        live: commitCurrent,
        borrow: input.borrow,
        prove: async tx =>
          (await prove(signal, tx, false)).status === 'current',
      });
      return { status, report, current, commitCurrent };
    },
  };
  proofs.set(input.report, proof);
}
