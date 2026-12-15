import type { readmitConversationHideRollback } from './readmitConversationHideRollback';

type Readmitted = Extract<
  Awaited<ReturnType<typeof readmitConversationHideRollback>>,
  { status: 'retry-offered' }
>;
type Lease = Readonly<{ id: string; version: number }>;
type Pending = Readmitted & { lease: Lease };

export function createOwnedPossibilityRollbackHandoff() {
  const pending = new Map<number, Pending>();
  const discard = async (entry: Pending) => {
    entry.turn.discardRetry();
    await entry.rollback.abandon().catch(() => false);
  };
  return {
    async retireSession(id: number) {
      const entry = pending.get(id);
      if (!entry) return;
      pending.delete(id);
      await discard(entry);
    },
    async offer(id: number, lease: Lease, ready: Readmitted) {
      const entry = { ...ready, lease };
      if (pending.has(id)) {
        await discard(entry);
        return false;
      }
      pending.set(id, entry);
      return true;
    },
    has(id: number, lease: Lease) {
      const entry = pending.get(id);
      return (
        entry?.lease.id === lease.id && entry.lease.version === lease.version
      );
    },
    async retireExact(id: number, lease: Lease) {
      const entry = pending.get(id);
      if (
        !entry ||
        entry.lease.id !== lease.id ||
        entry.lease.version !== lease.version
      )
        return;
      pending.delete(id);
      await discard(entry);
    },
    async takeRollback(
      id: number,
      lease: Lease,
      signal: AbortSignal,
      current: () => boolean,
    ) {
      const entry = pending.get(id);
      if (
        !entry ||
        entry.lease.id !== lease.id ||
        entry.lease.version !== lease.version
      )
        return;
      // Claim the exact retained Turn, never the generic recovery queue head.
      pending.delete(id);
      const live = () => !signal.aborted && current() && !signal.aborted;
      let committed = false;
      try {
        if (!live() || !(await entry.rollback.claim(signal, live)) || !live())
          return;
        const stamp = await entry.turn.retry(signal);
        committed = true;
        if (!live() || !stamp) return;
        const createdAt =
          stamp.committedPossibilityCreatedAt ??
          stamp.committedOverviewPossibilityCreatedAt;
        return createdAt
          ? { artifactId: entry.rollback.requestId, createdAt }
          : undefined;
      } finally {
        if (!committed) await discard(entry);
      }
    },
  };
}
