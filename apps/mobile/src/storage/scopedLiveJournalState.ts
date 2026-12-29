import type { WorkflowOperationIdentity } from '@orot/agent-runtime';
import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { stableJson } from '../aiFeatures/integration/evidenceUtils';
import type {
  LiveScopedJournalAuthority,
  LiveScopedOperationReceipt,
  LiveSteeringMutationWitness,
} from './liveScopedJournalAuthority';

type Entry = {
  readonly identity: string;
  readonly receipt?: LiveScopedOperationReceipt;
  revision: number;
  state: 'ready' | 'pending' | 'consumed';
  claim?: string;
};

const binding = (identity: WorkflowOperationIdentity) =>
  stableJson([
    identity.operationId,
    identity.purpose ?? null,
    identity.input,
    identity.evidenceReferences,
  ]);

export async function journalEpoch(sql: SqlExecutor) {
  const value = (
    await sql.execute(
      'SELECT value FROM conversation_journal_epoch WHERE id = 1',
    )
  ).rows[0]?.value;
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
    ? value
    : undefined;
}

/** No payload or claim from an erased durable row is restored. Only this original owner
 * retains an ephemeral, single-use dispatch claim and its original receipt. */
export async function createScopedLiveJournalState(
  database: SqlDatabase,
  authority: LiveScopedJournalAuthority,
  steering?: LiveSteeringMutationWitness,
) {
  const origin = await journalEpoch(database);
  const entries = new Map<string, Entry>();
  const retired = new Set<string>();
  let recoverable = origin !== undefined;
  const inspect = async (sql: SqlExecutor) => {
    const epoch = await journalEpoch(sql);
    if (epoch === undefined || epoch !== origin) recoverable = false;
    return epoch;
  };
  const find = (identity: WorkflowOperationIdentity) => {
    const entry = entries.get(identity.operationId);
    return entry?.identity === binding(identity) ? entry : undefined;
  };
  async function current(entry: Entry, sql: SqlExecutor) {
    // Unchanged durable epoch retains the existing strict journal/owner/CAS contract.
    // Optional scoped proof is only authority for the otherwise-erased live operation.
    if (recoverable) return true;
    try {
      return (
        !!entry.receipt &&
        (await steering?.current(sql)) === true &&
        (await entry.receipt.current(sql))
      );
    } catch {
      return false;
    }
  }
  return {
    inspect,
    origin,
    async dispose() {
      entries.clear();
      retired.clear();
      recoverable = false;
      await steering?.dispose().catch(() => {});
    },
    has: (identity: WorkflowOperationIdentity) =>
      entries.has(identity.operationId),
    get recoverable() {
      return recoverable;
    },
    async refresh() {
      try {
        await inspect(database);
      } catch {
        recoverable = false;
      }
      return recoverable;
    },
    async ready(
      identity: WorkflowOperationIdentity,
      sql: SqlExecutor,
      revision: number,
    ) {
      if (origin === undefined || retired.has(identity.operationId))
        return false;
      if (entries.has(identity.operationId)) {
        const entry = find(identity);
        return (
          !!entry &&
          entry.state === 'ready' &&
          entry.revision === revision &&
          (await current(entry, sql))
        );
      }
      let receipt: LiveScopedOperationReceipt | undefined;
      try {
        receipt = await authority.capture(identity, sql);
      } catch {
        // An unavailable source prefix (including a legitimate first call with zero reads)
        // cannot change the existing durable path, and cannot prove a later erased claim.
      }
      const entry: Entry = {
        identity: binding(identity),
        receipt,
        revision,
        state: 'ready',
      };
      if (!(await current(entry, sql))) return false;
      entries.set(identity.operationId, entry);
      return true;
    },
    async claim(
      identity: WorkflowOperationIdentity & { revision: number },
      sql: SqlExecutor,
      claim: string,
    ) {
      const entry = find(identity);
      if (
        !entry ||
        entry.state !== 'ready' ||
        entry.revision !== identity.revision ||
        !(await current(entry, sql))
      )
        return false;
      entry.claim = claim;
      entry.state = 'pending';
      return true;
    },
    reserveSettlement(identity: WorkflowOperationIdentity & { claim: string }) {
      const entry = find(identity);
      if (!entry || entry.state !== 'pending' || entry.claim !== identity.claim)
        return undefined;
      entry.state = 'consumed';
      entry.claim = undefined;
      return (sql: SqlExecutor) => current(entry, sql);
    },
    retire(identity: WorkflowOperationIdentity) {
      entries.delete(identity.operationId);
      retired.add(identity.operationId);
    },
  };
}
