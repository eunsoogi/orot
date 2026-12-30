import type { SqlExecutor } from '@orot/storage';
import { canonicalMutationKey } from './scopedMutationKeys';
import {
  readRecentAgentMemoryTapSchema,
  recentAgentMemoryTapCookie,
} from './recentAgentMemoryTapSchema';
import type { ScopedCanonicalWriterIdentity } from './scopedCanonicalWriterIdentity';

const rowKeys = {
  conversation_artifacts: ['id', 'session_id'],
  conversation_artifact_titles: ['id'],
  conversation_requests: [
    'id',
    'session_id',
    'session_version',
    'status',
    'preview_boundary',
  ],
  conversation_completions: ['request_id', 'session_id', 'message_id'],
  agent_memory_records: ['id'],
  agent_memory_recent_tap_v1: ['id'],
} as const;
export type CanonicalWriterTable = keyof typeof rowKeys;
export const scopedCanonicalWriterTables = Object.keys(
  rowKeys,
) as CanonicalWriterTable[];
const writerTable = (value: string): value is CanonicalWriterTable =>
  Object.hasOwn(rowKeys, value);
export const writerEventsTable = 'orot_scope_writer_events';
/** Read the real stock key before any trigger can record an event. Unknown
 * table/key shape, additional unique keys or unproved tap definitions refuse. */
export async function proveScopedCanonicalWriterTable(
  tx: SqlExecutor,
  table: string,
) {
  if (!writerTable(table)) return;
  const key = await canonicalMutationKey(tx, table);
  const columns = rowKeys[table];
  if (key?.columns.length !== 1 || key.columns[0] !== `"${columns[0]}"`) return;
  const info = await tx.execute(
    "SELECT name FROM pragma_table_info(?, 'main')",
    [table],
  );
  if (!columns.every(column => info.rows.some(row => row.name === column)))
    return;
  if (
    table === 'agent_memory_recent_tap_v1' &&
    recentAgentMemoryTapCookie(
      (await readRecentAgentMemoryTapSchema(tx)).rows,
    ) === undefined
  )
    return;
  return { table, columns };
}
type Event = 'INSERT' | 'UPDATE' | 'DELETE';
export type CanonicalWriterEvent = Readonly<{
  eventId: number;
  table: string;
  event: Event;
  old: unknown;
  next: unknown;
}>;
const tuple = (value: unknown, expected: readonly unknown[]) =>
  Array.isArray(value) &&
  value.length === expected.length &&
  value.every((item, index) => item === expected[index]);
const singleId = (value: unknown) =>
  Array.isArray(value) && value.length === 1 && typeof value[0] === 'string'
    ? value[0]
    : undefined;
/** An actual event must have the expected row/key and exact operation. No
 * arbitrary update/delete of conversation artifacts or request transitions. */
export function canonicalWriterOwnsEvent(
  identity: ScopedCanonicalWriterIdentity,
  event: CanonicalWriterEvent,
) {
  const { table, event: op, old, next } = event;
  if (identity.kind === 'conversation-completion') {
    const { sessionId, sessionVersion, requestId, artifactId } = identity;
    if (op === 'INSERT' && old === null) {
      if (table === 'conversation_artifacts')
        return tuple(next, [artifactId, sessionId]);
      if (table === 'conversation_artifact_titles')
        return tuple(next, [artifactId]);
      if (table === 'conversation_completions')
        return tuple(next, [requestId, sessionId, artifactId]);
    }
    const boundary = Array.isArray(old) ? old[4] : undefined;
    return (
      table === 'conversation_requests' &&
      op === 'UPDATE' &&
      typeof boundary === 'number' &&
      Number.isSafeInteger(boundary) &&
      boundary >= 0 &&
      tuple(old, [requestId, sessionId, sessionVersion, 'active', boundary]) &&
      tuple(next, [requestId, sessionId, sessionVersion, 'completed', boundary])
    );
  }
  if (identity.kind === 'conversation-preview') {
    const { sessionId, sessionVersion, requestId, oldBoundary, newBoundary } =
      identity;
    return (
      table === 'conversation_requests' &&
      op === 'UPDATE' &&
      tuple(old, [
        requestId,
        sessionId,
        sessionVersion,
        'active',
        oldBoundary,
      ]) &&
      tuple(next, [requestId, sessionId, sessionVersion, 'active', newBoundary])
    );
  }
  if (
    table !== 'agent_memory_records' &&
    table !== 'agent_memory_recent_tap_v1'
  )
    return false;
  const before = singleId(old),
    after = singleId(next);
  const key = op === 'DELETE' ? before : after;
  const admitted = identity.writes.find(write => write.id === key);
  if (!admitted) return false;
  if (op === 'INSERT') return old === null && admitted.operation === 'upsert';
  if (op === 'UPDATE')
    return before === after && admitted.operation === 'upsert';
  return (
    next === null &&
    (admitted.operation === 'delete' || table === 'agent_memory_recent_tap_v1')
  );
}
