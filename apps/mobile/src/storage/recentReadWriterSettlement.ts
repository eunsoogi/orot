import type { SqlDatabase } from '@orot/storage';
import { BoundReadWitnessUnavailable } from './boundReadResultWitness';
import { awaitIndependentReadSettlementResult } from './protectedReadEpoch';

/** Both Records cursors share the same guarded owner, not a generic SQL retry. */
export const recentInitialReadBudgetMs = 2_500;

export class RecentWriterStillSettling extends BoundReadWitnessUnavailable {
  constructor(
    private readonly database: SqlDatabase,
    private readonly current: () => boolean,
  ) {
    super('Records first-page writer is still settling.');
  }

  /** Wait once for the captured writer guard to settle. The caller must obtain
   * fresh native protection and a new independent read witness afterward. */
  async wait(signal: AbortSignal) {
    return (
      !signal.aborted &&
      this.current() &&
      (await awaitIndependentReadSettlementResult(
        this.database,
        recentInitialReadBudgetMs,
        signal,
      )) === 'settled' &&
      !signal.aborted &&
      this.current()
    );
  }
}
