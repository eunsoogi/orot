import type { SqlExecutor } from '@orot/storage';
import type { scopedHealthLiveProof } from '../healthEvidence/healthContext/scopedHealthLiveProof';
import type { HealthContextReport } from '../healthEvidence/healthContext/types';
import { RetainedSourceInvalidError } from '../aiFeatures/integration/retainedSourceError';
import { ownedTransactionCommit } from './scopedMutationControl';

export type ScopedPeriodProof = NonNullable<
  ReturnType<typeof scopedHealthLiveProof>
>;
export type ScopedPeriodCheck = {
  current(): boolean;
  commitCurrent(): boolean;
};
export const retiredScopedPeriod = () =>
  new RetainedSourceInvalidError(
    'The original retained health evidence owner retired.',
  );
/** Same original witness and actual borrowed native transaction for any
 * currently retained health period, never an equivalent new receipt. */
export async function proveOwnedScopedPeriod(input: {
  proof: ScopedPeriodProof;
  tx: SqlExecutor;
  signal?: AbortSignal;
  current(): boolean;
  validate(report: HealthContextReport): Promise<void> | void;
}): Promise<ScopedPeriodCheck> {
  const { proof, tx, signal } = input;
  if (!input.current()) throw retiredScopedPeriod();
  const result = await proof.readCurrent(signal ?? proof.run.signal, tx);
  if (result.status === 'changed' || !input.current())
    throw retiredScopedPeriod();
  if (
    result.status !== 'current' ||
    !result.report ||
    !result.current ||
    !result.commitCurrent ||
    !result.current()
  )
    throw new Error(
      'The original health evidence could not be read in the writer.',
    );
  await input.validate(result.report);
  if (!result.current())
    throw new Error('The retained health writer proof is unavailable.');
  return { current: result.current, commitCurrent: result.commitCurrent };
}
export function sealOwnedScopedPeriods(
  tx: SqlExecutor,
  checks: readonly (ScopedPeriodCheck | undefined)[],
  current: () => boolean,
  requireCurrent: () => void,
) {
  if (!current() || checks.some(check => !check?.current()))
    throw new Error('The retained health writer proof is unavailable.');
  const commit = ownedTransactionCommit(tx);
  if (!commit) throw new Error('The retained native writer is unavailable.');
  commit(() => {
    requireCurrent();
    if (!current() || checks.some(check => !check?.commitCurrent()))
      throw retiredScopedPeriod();
  });
}
