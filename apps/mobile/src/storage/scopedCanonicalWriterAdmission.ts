import type { SqlExecutor } from '@orot/storage';
import { ownedTransactions, sameCounter } from './scopedMutationControl';
import type { ScopedCanonicalWriterIdentity } from './scopedCanonicalWriterIdentity';
import { writerEventsTable } from './scopedCanonicalWriterRows';
const owners = new WeakMap<object, ScopedCanonicalWriterIdentity>();
export const admittedScopedCanonicalWriter = (tx: SqlExecutor) =>
  owners.get(ownedTransactions.get(tx)?.writerIdentityKey ?? tx);
export const retireScopedCanonicalWriter = (tx: SqlExecutor) =>
  owners.delete(ownedTransactions.get(tx)?.writerIdentityKey ?? tx);
/** Only the actual current native writer may submit an identity. Existing
 * app validation and writer behavior remain authoritative if no proof exists. */
export async function admitScopedCanonicalWriter(
  tx: SqlExecutor,
  identity: ScopedCanonicalWriterIdentity,
) {
  const native = ownedTransactions.get(tx);
  if (
    !native ||
    native.recordEpoch() === undefined ||
    owners.has(native.writerIdentityKey)
  )
    return;
  try {
    const scope = await tx.execute(
      "SELECT 1 FROM sqlite_temp_master WHERE type='table' AND name=?",
      [writerEventsTable],
    );
    if (scope.rows.length !== 1) return;
    if (
      identity.kind === 'conversation-completion' ||
      identity.kind === 'conversation-preview'
    ) {
      if (
        !identity.sessionId ||
        !identity.requestId ||
        !sameCounter(identity.sessionVersion)
      )
        return;
      if (
        identity.kind === 'conversation-completion' &&
        identity.requestId !== identity.artifactId
      )
        return;
      if (
        identity.kind === 'conversation-preview' &&
        (!sameCounter(identity.oldBoundary) ||
          !sameCounter(identity.newBoundary) ||
          identity.newBoundary !== identity.oldBoundary + 1)
      )
        return;
      const request = await tx.execute(
        "SELECT preview_boundary FROM conversation_requests WHERE id=? AND session_id=? AND session_version=? AND status='active'",
        [identity.requestId, identity.sessionId, identity.sessionVersion],
      );
      if (
        request.rows.length !== 1 ||
        (identity.kind === 'conversation-preview' &&
          request.rows[0]?.preview_boundary !== identity.oldBoundary)
      )
        return;
      if (
        native.recordEpoch() !== undefined &&
        ownedTransactions.get(tx) === native
      )
        owners.set(native.writerIdentityKey, Object.freeze({ ...identity }));
    } else {
      if (
        !identity.writes.length ||
        new Set(identity.writes.map(write => write.id)).size !==
          identity.writes.length ||
        identity.writes.some(
          write =>
            !write.id ||
            (write.operation !== 'upsert' && write.operation !== 'delete'),
        )
      )
        return;
      if (
        native.recordEpoch() !== undefined &&
        ownedTransactions.get(tx) === native
      )
        owners.set(
          native.writerIdentityKey,
          Object.freeze({
            ...identity,
            writes: Object.freeze(
              identity.writes.map(write => Object.freeze({ ...write })),
            ),
          }),
        );
    }
  } catch {
    /* absence of proof never grants source independence */
  }
}
