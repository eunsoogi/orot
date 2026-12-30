import {
  admittedCanonicalWriterStatement,
  agentMemoryAttestSql,
  agentMemoryDeleteSql,
  agentMemoryUpsertSql,
  conversationArtifactInsertSql,
  conversationCompletionInsertSql,
  conversationRequestCompleteSql,
  conversationPreviewBoundaryUpdateSql,
} from '../scopedCanonicalWriterStatements';
import type { ScopedCanonicalWriterIdentity } from '../scopedCanonicalWriterIdentity';

const conversation = {
  kind: 'conversation-completion',
  sessionId: 'session',
  sessionVersion: 3,
  requestId: 'request',
  artifactId: 'request',
} as const satisfies ScopedCanonicalWriterIdentity;
const memory = {
  kind: 'memory-write',
  writes: [
    { id: 'upsert', operation: 'upsert' },
    { id: 'delete', operation: 'delete' },
  ],
} as const satisfies ScopedCanonicalWriterIdentity;
const at = '2035-01-01T00:00:00.000Z';
const result = JSON.stringify({
  id: 'request',
  sessionId: 'session',
  createdAt: at,
  status: 'complete',
});
const record = JSON.stringify({ id: 'upsert', text: 'synthetic' });

test('exact canonical completion statements retain their original request, session and artifact bindings', () => {
  const allowed = (
    sql: string,
    bindings: Parameters<typeof admittedCanonicalWriterStatement>[2],
  ) => admittedCanonicalWriterStatement(conversation, sql, bindings);
  expect(
    allowed(conversationArtifactInsertSql, ['request', 'session', at, result]),
  ).toBe(true);
  expect(allowed(conversationRequestCompleteSql, ['request'])).toBe(true);
  expect(
    allowed(conversationCompletionInsertSql, ['request', 'session', 'request']),
  ).toBe(true);
  expect(
    allowed(conversationArtifactInsertSql, [
      'request',
      'wrong-session',
      at,
      result,
    ]),
  ).toBe(false);
  expect(
    allowed(conversationArtifactInsertSql, [
      'request',
      'session',
      at,
      result.replace('complete', 'partial'),
    ]),
  ).toBe(false);
  expect(allowed(conversationRequestCompleteSql, ['wrong-request'])).toBe(
    false,
  );
  expect(
    allowed(conversationCompletionInsertSql, [
      'request',
      'session',
      'wrong-artifact',
    ]),
  ).toBe(false);
  expect(
    allowed(
      "UPDATE conversation_requests SET status='completed', question='changed' WHERE id=? AND status='active'",
      ['request'],
    ),
  ).toBe(false);
});

test('exact canonical memory statements retain the approved id and action at each binding', () => {
  const allowed = (
    sql: string,
    bindings: Parameters<typeof admittedCanonicalWriterStatement>[2],
  ) => admittedCanonicalWriterStatement(memory, sql, bindings);
  expect(allowed(agentMemoryUpsertSql, ['upsert', record, 'upsert'])).toBe(
    true,
  );
  expect(
    allowed(agentMemoryAttestSql, [1, 123, 'upsert', record, 1, 123]),
  ).toBe(true);
  expect(allowed(agentMemoryDeleteSql, ['delete'])).toBe(true);
  expect(allowed(agentMemoryUpsertSql, ['upsert', record, 'wrong'])).toBe(
    false,
  );
  expect(
    allowed(agentMemoryUpsertSql, [
      'upsert',
      JSON.stringify({ id: 'wrong' }),
      'upsert',
    ]),
  ).toBe(false);
  expect(
    allowed(agentMemoryAttestSql, [1, 123, 'upsert', record, 1, 124]),
  ).toBe(false);
  expect(allowed(agentMemoryDeleteSql, ['upsert'])).toBe(false);
  expect(
    allowed('UPDATE agent_memory_records SET record_json=? WHERE id=?', [
      record,
      'upsert',
    ]),
  ).toBe(false);
});

test('the exact active preview boundary is a distinct writer, not a completion grant', () => {
  const preview = {
    kind: 'conversation-preview',
    sessionId: 'session',
    sessionVersion: 3,
    requestId: 'request',
    oldBoundary: 4,
    newBoundary: 5,
  } as const satisfies ScopedCanonicalWriterIdentity;
  expect(
    admittedCanonicalWriterStatement(
      preview,
      conversationPreviewBoundaryUpdateSql,
      [5, 'request'],
    ),
  ).toBe(true);
  expect(
    admittedCanonicalWriterStatement(
      preview,
      conversationPreviewBoundaryUpdateSql,
      [6, 'request'],
    ),
  ).toBe(false);
  expect(
    admittedCanonicalWriterStatement(
      preview,
      conversationPreviewBoundaryUpdateSql,
      [5, 'other'],
    ),
  ).toBe(false);
  expect(
    admittedCanonicalWriterStatement(preview, conversationRequestCompleteSql, [
      'request',
    ]),
  ).toBe(false);
  expect(
    admittedCanonicalWriterStatement(
      conversation,
      conversationPreviewBoundaryUpdateSql,
      [5, 'request'],
    ),
  ).toBe(false);
});
