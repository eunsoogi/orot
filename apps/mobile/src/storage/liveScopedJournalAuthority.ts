import type { WorkflowOperationIdentity } from '@orot/agent-runtime';
import type { SqlExecutor } from '@orot/storage';

/** An original live reader's proof, valid only inside the admitted native transaction. */
export interface LiveScopedOperationReceipt {
  current(tx: SqlExecutor): Promise<boolean>;
}

/** Only the original protected request owner may create this capability. It is never serialized. */
export interface LiveScopedJournalAuthority {
  capture(
    identity: WorkflowOperationIdentity,
    tx: SqlExecutor,
  ): Promise<LiveScopedOperationReceipt | undefined>;
}

/** Original native run-scoped, payload-free steering inventory proof. */
export interface LiveSteeringMutationWitness {
  current(tx: SqlExecutor): Promise<boolean>;
  dispose(): Promise<void>;
}
