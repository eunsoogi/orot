import type { SqlExecutor } from '@orot/storage';
import type { PersistedMemoryRecord } from '@orot/agent-memory';
import type { ConversationArtifact } from './conversationArtifactCodec';
import { admitScopedCanonicalWriter } from './scopedCanonicalWriterAdmission';

/** Exact canonical row ownership, supplied only by the already-validating
 * stock writer. The native transaction owns the lifetime of this receipt;
 * no content, reusable consent, or recovered source is part of it. */
export type ScopedCanonicalWriterIdentity =
  | Readonly<{
      kind: 'conversation-completion';
      sessionId: string;
      sessionVersion: number;
      requestId: string;
      artifactId: string;
    }>
  | Readonly<{
      kind: 'conversation-preview';
      sessionId: string;
      sessionVersion: number;
      requestId: string;
      oldBoundary: number;
      newBoundary: number;
    }>
  | Readonly<{
      kind: 'memory-write';
      writes: readonly Readonly<{
        id: string;
        operation: 'upsert' | 'delete';
      }>[];
    }>;

/** Existing artifact authority and the final native seal still govern this
 * write. A partial or legacy response never claims completion authority. */
export async function admitConversationWriter(
  tx: SqlExecutor,
  artifact: ConversationArtifact,
  sessionVersion: number,
) {
  if (artifact.status === 'complete')
    await admitScopedCanonicalWriter(tx, {
      kind: 'conversation-completion',
      sessionId: artifact.sessionId,
      sessionVersion,
      requestId: artifact.id,
      artifactId: artifact.id,
    });
}

/** The original active-request check owns this exact boundary transition.
 * A preview never grants completion or any new source authority. */
export async function admitConversationPreviewWriter(
  tx: SqlExecutor,
  lease: { requestId: string; sessionId: string; sessionVersion: number },
  oldBoundary: number,
  newBoundary: number,
) {
  await admitScopedCanonicalWriter(tx, {
    kind: 'conversation-preview',
    ...lease,
    oldBoundary,
    newBoundary,
  });
}

/** Only explicit records owned by this canonical batch may receive a row
 * permit. Other memory withdrawals or cascades have no such permit. */
export async function admitMemoryWriter(
  tx: SqlExecutor,
  writes: ReadonlyMap<string, PersistedMemoryRecord | null>,
) {
  if ([...writes].some(([id, record]) => record && record.id !== id)) return;
  if (writes.size)
    await admitScopedCanonicalWriter(tx, {
      kind: 'memory-write',
      writes: [...writes].map(([id, record]) => ({
        id,
        operation: record ? 'upsert' : 'delete',
      })),
    });
}
