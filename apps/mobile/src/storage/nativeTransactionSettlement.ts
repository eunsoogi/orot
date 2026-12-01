import type { SqlDatabase } from '@orot/storage';

type Settlement = 'committed' | 'rolled_back' | 'unconfirmed';
type Work = Parameters<SqlDatabase['transaction']>[0];
type Observe = (settlement: Settlement) => void;

export type NativeSettledTransaction = (
  work: Work,
  observe: Observe,
) => Promise<void>;

type NativeAttempt =
  | { settlement: Settlement; completed: true }
  | { settlement: Settlement; completed: false; error: unknown };

function isSettlement(value: unknown): value is Settlement {
  return (
    value === 'committed' || value === 'rolled_back' || value === 'unconfirmed'
  );
}

/** Receipt delivery belongs to this call, not to the thrown JS error, the
 * callback's result, or a later operation that happens to find autocommit on. */
export async function nativeTransactionAttempt(
  transaction: NativeSettledTransaction,
  work: Work,
): Promise<NativeAttempt> {
  const receipt: { observed: boolean; settlement: Settlement } = {
    observed: false,
    settlement: 'unconfirmed',
  };
  const observe = (value: Settlement) => {
    receipt.settlement =
      !receipt.observed && isSettlement(value) ? value : 'unconfirmed';
    receipt.observed = true;
  };
  try {
    await transaction(work, observe);
    if (receipt.settlement === 'unconfirmed')
      throw new Error('The native transaction did not settle.');
    return { settlement: receipt.settlement, completed: true };
  } catch (error) {
    return { settlement: receipt.settlement, completed: false, error };
  }
}
