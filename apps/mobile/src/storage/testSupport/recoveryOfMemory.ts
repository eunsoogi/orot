import type { SqlDatabase } from '@orot/storage';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import { retainedMemory } from '../../aiFeatures/integration/retainedMaterial';
import { contents, memoryRecord, secret } from './deletedMemoryText';

const at = '2026-10-05T00:00:00.000Z';

export const addEvidence = (
  registry: LocalEvidenceReferenceRegistry,
  sourceKind: 'personal_record' | 'reviewed_memory',
  id: string,
  words: string,
) => {
  const record = memoryRecord(id, 'withdrawn');
  const revision = fingerprint({ text: record.text, meta: record.meta });
  const reference = {
    sourceKind,
    sourceId: id,
    sourceRevision: revision,
    evidenceId: id,
    evidenceRevision: revision,
    locator: null,
    effectiveTime: null,
    reviewState: 'reviewed' as const,
  };
  return registry.add({
    reference,
    content: words,
    retained: retainedMemory(record),
    validate: async () => true,
    readSource: async () => ({
      status: 'available',
      document: {
        sourceKind: 'reviewed_memory',
        record: { ...record, vector: new Float32Array(record.vector) },
      },
    }),
  });
};

/** Raw IDs are stored apart from the text: a batch names its evidence by an
 * alias, and only the registry snapshot maps the alias to the memory. */
export function reconstruction(memoryId: string, words: string, read: boolean) {
  const registry = new LocalEvidenceReferenceRegistry();
  const record = addEvidence(registry, 'personal_record', 'some-record', words);
  // Every search candidate is registered, also one that no batch returned.
  const memory = addEvidence(registry, 'reviewed_memory', memoryId, words);
  return {
    registry: registry.snapshot(),
    evidenceBatches: [
      { items: [record], coverage: [], conflicts: [] },
      { items: read ? [memory] : [], coverage: [], conflicts: [] },
    ],
  };
}

/** Where the stored rows say which memory a request read. */
export const readings = {
  'a saved answer': (request, memory) => [
    `conversation_artifact_sources VALUES ('${request}', 'reviewed_memory', '${memory}')`,
  ],
  'a tool step': (request, memory) => [
    `conversation_tool_events VALUES ('session', '${request}', '${at}', 'run-${request}', 'call', '{}')`,
    `conversation_tool_dependencies VALUES ('key-${request}', 'session', 'run-${request}', 'call', 'reviewed_memory', '${memory}')`,
  ],
  'an interrupted preview': (request, memory) => [
    `conversation_request_previews VALUES ('${request}', 'session', 0, 1, '${JSON.stringify(
      {
        sources: [
          {
            reference: { sourceKind: 'reviewed_memory', sourceId: memory },
            records: [{ kind: 'reviewed_memory', id: memory, revision: 'r' }],
          },
        ],
      },
    )}', 'Partial answer')`,
  ],
  'continuation data': (request, memory) => [
    `conversation_cold_resumes VALUES ('${request}', '${JSON.stringify({
      reconstruction: reconstruction(memory, `${secret} evidence`, true),
    })}', '{}')`,
  ],
  'recovery data of a save': (request, memory) => [
    `conversation_action_recovery VALUES ('${request}', '${JSON.stringify({
      preparedInput: `${secret} messages`,
      reconstruction: {
        reconstruction: reconstruction(memory, `${secret} evidence`, true),
      },
    })}', 'committed', 'entry')`,
    `conversation_action_recovery_claims VALUES ('${request}', '{"stage":"${secret}"}', 'process', 1)`,
  ],
} satisfies Record<string, (request: string, memory: string) => string[]>;
export type Reading = keyof typeof readings;

/** A request with its journal, whose rows name evidence only by alias. */
export async function saveWork(
  database: SqlDatabase,
  request: string,
  status: 'active' | 'interrupted' | 'completed',
  words: string,
  statements: readonly string[] = [],
) {
  const refs = '[{"sourceKind":"reviewed_memory","sourceId":"s2"}]';
  for (const statement of [
    `conversation_requests (id, session_id, session_version, question, created_at, status) VALUES ('${request}', 'session', 0, 'Synthetic question', '${at}', '${status}')`,
    `conversation_request_identities VALUES ('${request}')`,
    `conversation_operation_journal VALUES ('${request}', 'run-${request}', 'call-1', '${words} request', '${refs}', 'completed', 1, 'claim', '${words} result', NULL)`,
    `conversation_operation_journal VALUES ('${request}', 'run-${request}', 'call-2', '${words} request', '${refs}', 'ready', 0, NULL, NULL, NULL)`,
    `conversation_steering VALUES ('${request}', 'run-${request}', 'steer', 1, 'Typed by the person', 'applied')`,
    `conversation_steering_bindings VALUES ('${request}', 'run-${request}', 'call-1', '${words} base', '${words} payload', 1)`,
    ...statements,
  ])
    await database.execute(`INSERT INTO ${statement}`);
}

/** The continuation owner. Only a pause gives it a boundary, which then says
 * that the request read no memory. */
export const owner = (
  request: string,
  claimed = 0,
  paused = true,
  boundary = '{"readMemories":[]}',
) =>
  `conversation_workflow_resumes VALUES ('${request}', '${JSON.stringify({
    operationRunId: `run-${request}`,
    threadId: `thread-${request}`,
  })}', ${paused ? `'checkpoint', '${boundary}'` : 'NULL, NULL'}, 0, ${claimed})`;

/** What makes a request continuable after the app ended. */
export const snapshots = {
  'a pause': (request, memory = 'memory') => [
    owner(request),
    `conversation_cold_resumes VALUES ('${request}', '${JSON.stringify({
      attempt: 0,
      checkpointId: 'checkpoint',
      reconstruction: reconstruction(memory, 'Other evidence', false),
    })}', '{}')`,
  ],
  'a finished save': (request, memory = 'memory') => [
    owner(request, 0, false),
    `langgraph_checkpoints (thread_id, checkpoint_ns, checkpoint_id, checkpoint_type, checkpoint, metadata_type, metadata) VALUES ('thread-${request}', '', 'checkpoint', 'json', x'00', 'json', x'00')`,
    `conversation_action_recovery VALUES ('${request}', '${JSON.stringify({
      attempt: 0,
      claimed: 0,
      checkpointId: 'checkpoint',
      reconstruction: {
        reconstruction: reconstruction(memory, 'Other evidence', false),
      },
    })}', 'committed', 'entry')`,
  ],
} satisfies Record<string, (request: string, memory?: string) => string[]>;

/** Work that did not read the memory, although its search listed it. */
export const saveOtherWork = (database: SqlDatabase, memory = 'memory') =>
  saveWork(database, 'other', 'interrupted', 'Other', [
    ...readings['an interrupted preview']('other', 'kept'),
    ...snapshots['a pause']('other', memory),
  ]);

/** The rows of one request in every conversation table. */
export async function rowsOf(database: SqlDatabase, request: string) {
  const entries = Object.entries(await contents(database))
    .filter(([name]) => name.startsWith('conversation_'))
    .map(
      ([name, rows]) =>
        [
          name,
          (rows as Record<string, unknown>[]).filter(row =>
            Object.values(row).includes(request),
          ),
        ] as const,
    )
    .filter(([, rows]) => rows.length);
  return Object.fromEntries(entries);
}
