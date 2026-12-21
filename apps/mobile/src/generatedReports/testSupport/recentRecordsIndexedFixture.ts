import {
  createRecordRepository,
  localConversationMemoryIdPrefix,
  runMigrations,
  type SqlDatabase,
  type SqlValue,
} from '@orot/storage';
import { completeCanonicalLocalStorageSetup } from '../../storage/canonicalLocalStorageSetup';
import { setupConversationArtifactSchema } from '../../storage/conversationArtifactSchema';
import { openInterleavableRecentSourceDatabase } from '../../storage/testSupport/interleavableRecentSourceDatabase';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { SqlCipherAgentMemoryStorage } from '../../storage/agentMemoryStorage';
import { advanceRecentSummaryIndex } from '../../storage/recentSummaryCatalogIndex';
import { advanceRecentConversationIndex } from '../../storage/recentConversationCatalogIndex';
import { advanceRecentVisitIndex } from '../../storage/recentVisitCatalogIndex';
import { advanceRecentManualIndex } from '../../storage/recentManualCatalogIndex';
import {
  readCatalog,
  readProtectedOrdinaryCatalog,
  type CatalogCursor,
} from '../catalog';

export interface CapturedSqlStatement {
  readonly sql: string;
  readonly params: readonly SqlValue[];
}

/** Open a canonical encrypted-equivalent SQLite fixture with all recent catalog
 * indexes, visit policy, conversation artifacts, and optional SQL capture. */
export async function openCanonicalRecentCatalogFixture() {
  const statements: CapturedSqlStatement[] = [];
  let recording = false;
  const owner = openInterleavableRecentSourceDatabase();
  const database = guardedNativeDatabase(owner.database);
  const repo = createRecordRepository(database);
  const observed: SqlDatabase = guardedNativeDatabase({
    async execute(sql, params = []) {
      if (recording) statements.push({ sql, params });
      return database.execute(sql, params);
    },
    transaction(work) {
      return database.transaction(tx =>
        work({
          execute(sql, params = []) {
            if (recording) statements.push({ sql, params });
            return tx.execute(sql, params);
          },
          commit: () => tx.commit(),
          rollback: () => tx.rollback(),
        }),
      );
    },
  });

  await runMigrations(database);
  await database.execute(
    'CREATE TABLE IF NOT EXISTS visit_period_policy (question_id TEXT NOT NULL, revision TEXT NOT NULL, status TEXT NOT NULL, PRIMARY KEY(question_id,revision))',
  );
  await completeCanonicalLocalStorageSetup(database, repo, () => true);
  await database.transaction(setupConversationArtifactSchema);

  return {
    database,
    observed,
    repo,
    statements,
    setRecording(active: boolean) {
      recording = active;
      if (active) statements.length = 0;
    },
    close: owner.close,
  };
}

export async function settleAllRecentCatalogIndexes(database: SqlDatabase) {
  for (const advance of [
    advanceRecentSummaryIndex,
    advanceRecentConversationIndex,
    advanceRecentVisitIndex,
    advanceRecentManualIndex,
  ]) {
    let done = false;
    while (!done) {
      await database.transaction(async tx => {
        done = await advance(tx, () => true);
      });
    }
  }
}

export async function collectAllRecentCatalogPages(
  database: SqlDatabase,
  indexed: boolean,
  pageSize = 6,
) {
  const all = [];
  let before: CatalogCursor | undefined;
  for (let guard = 0; guard < 30; guard++) {
    const page = indexed
      ? await (async () => {
          let rows: Awaited<ReturnType<typeof readProtectedOrdinaryCatalog>> =
            [];
          await database.transaction(async tx => {
            rows = await readProtectedOrdinaryCatalog(
              tx,
              before,
              undefined,
              pageSize,
            );
          });
          return rows;
        })()
      : await readCatalog(database, before, true, undefined, pageSize);
    all.push(...page);
    if (page.length < pageSize) break;
    const tail = page.at(-1)!;
    before = { createdAt: tail.createdAt, key: tail.key };
  }
  return all;
}

function summaryJson(id: string, createdAt: string, health: boolean) {
  return JSON.stringify({
    id,
    createdAt,
    providerId: 'fixture',
    modelId: 'fixture',
    inputLineage: 'complete',
    sources: [],
    analysis: {
      ...(health ? { presentation: 'symptom_summary' } : {}),
      hypotheses: [],
    },
  });
}

function memoryJson(id: string, createdAt: number) {
  return JSON.stringify({
    id,
    text: 'Memory body',
    vector: [1],
    tags: [],
    entities: [],
    importance: 0.5,
    createdAt,
    reinforcements: 0,
    meta: {
      memoryKey: id,
      kind: 'preference',
      provenance: { sourceIds: [], reviewState: 'user_confirmed' },
    },
  });
}

/** Seed a balanced dataset across summaries, visit questions, conversations,
 * manual notes, saved agent memories, and symptom entries for scaling tests. */
export async function seedMixedRecentRecordsDataset(count: number) {
  const fixture = await openCanonicalRecentCatalogFixture();
  await new SqlCipherAgentMemoryStorage(fixture.database).load();
  const baseMs = Date.parse('2026-11-01T00:00:00.000Z');
  const perKind = Math.floor(count / 5);
  const remainder = count - perKind * 5;
  const iso = (offsetMs: number) => new Date(baseMs + offsetMs).toISOString();

  await fixture.database.transaction(async tx => {
    await tx.execute(
      "INSERT OR IGNORE INTO conversation_artifact_sessions (id, generation, hidden, version) VALUES ('sess-1', 0, 0, 1)",
    );
    for (let i = 0; i < perKind + remainder; i++) {
      const id = `sum-${String(i).padStart(5, '0')}`;
      const ts = iso(i * 5000 + 1000);
      await tx.execute(
        'INSERT INTO symptom_summary_runs (id, created_at, model_name, result_json) VALUES (?, ?, ?, ?)',
        [id, ts, 'fixture', summaryJson(id, ts, i % 2 === 0)],
      );
    }
    for (let i = 0; i < perKind; i++) {
      const pad = String(i).padStart(5, '0');
      const ts = iso(i * 5000 + 2000);
      const convTs = iso(i * 5000 + 3000);
      const noteTs = iso(i * 5000 + 4000);
      const ms = baseMs + i * 5000 + 5000;
      await tx.execute(
        'INSERT INTO visit_questions (id, recorded_at, effective_at, ingested_at, payload_json) VALUES (?, ?, ?, ?, ?)',
        [
          `vq-${pad}`,
          ts,
          ts,
          ts,
          `{"id":"vq-${pad}","appointmentId":"appt-${pad}"}`,
        ],
      );
      await tx.execute(
        'INSERT INTO symptom_entries (id, recorded_at, effective_at, ingested_at, payload_json) VALUES (?, ?, ?, ?, ?)',
        [`sym-${pad}`, ts, ts, ts, `{"id":"sym-${i}","startedAt":"${ts}"}`],
      );
      await tx.execute(
        'INSERT INTO conversation_artifacts (id, session_id, created_at, result_json) VALUES (?, ?, ?, ?)',
        [
          `conv-${pad}`,
          'sess-1',
          convTs,
          `{"id":"conv-${pad}","sessionId":"sess-1","status":"complete","entryIntent":"possibilities","answer":"Synthetic","createdAt":"${convTs}"}`,
        ],
      );
      await tx.execute(
        "INSERT INTO conversation_requests (id, session_id, session_version, question, created_at, status) VALUES (?, ?, 1, 'Synthetic?', ?, 'completed')",
        [`conv-${pad}`, 'sess-1', convTs],
      );
      await tx.execute(
        'INSERT INTO conversation_completions (request_id, session_id, message_id) VALUES (?, ?, ?)',
        [`conv-${pad}`, 'sess-1', `conv-${pad}`],
      );
      await tx.execute(
        "INSERT INTO manual_history_entries (id, entry_kind, date_known, recorded_at, ingested_at, payload_json) VALUES (?, 'note', 0, ?, ?, '{}')",
        [`${localConversationMemoryIdPrefix}${pad}`, noteTs, noteTs],
      );
      await tx.execute(
        'INSERT INTO agent_memory_records (id, record_json, recent_metadata_version, recent_created_at_ms, recent_legacy_pending) VALUES (?, ?, 1, ?, 0)',
        [`mem-${pad}`, memoryJson(`mem-${pad}`, ms), ms],
      );
    }
  });

  await settleAllRecentCatalogIndexes(fixture.database);
  return fixture;
}
