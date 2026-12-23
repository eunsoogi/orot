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

/** Seed a balanced dataset across summaries, visit questions, conversations,
 * manual notes, saved agent memories, and symptom entries via set-based SQL. */
export async function seedMixedRecentRecordsDataset(count: number) {
  const fixture = await openCanonicalRecentCatalogFixture();
  await new SqlCipherAgentMemoryStorage(fixture.database).load();
  const baseSec = Math.floor(Date.parse('2026-11-01T00:00:00.000Z') / 1000);
  const perKind = Math.floor(count / 5);
  const summaryCount = count - perKind * 4;
  const iso = (offsetSec: number) =>
    `strftime('%Y-%m-%dT%H:%M:%S.000Z', ${baseSec} + i * 5 + ${offsetSec}, 'unixepoch')`;
  const pad = "printf('%05d', i)";

  await fixture.database.transaction(async tx => {
    await tx.execute(
      "INSERT OR IGNORE INTO conversation_artifact_sessions (id, generation, hidden, version) VALUES ('sess-1', 0, 0, 1)",
    );
    await tx.execute(
      `WITH RECURSIVE seq(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM seq WHERE i + 1 < ?)
       INSERT INTO symptom_summary_runs (id, created_at, model_name, result_json)
       SELECT 'sum-'||${pad}, ${iso(1)}, 'fixture',
         '{"id":"sum-'||${pad}||'","createdAt":"'||${iso(1)}||'","providerId":"fixture","modelId":"fixture","inputLineage":"complete","sources":[],"analysis":{'||
         CASE WHEN i % 2 = 0 THEN '"presentation":"symptom_summary",' ELSE '' END||'"hypotheses":[]}}'
       FROM seq`,
      [summaryCount],
    );
    await tx.execute(
      `WITH RECURSIVE seq(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM seq WHERE i + 1 < ?)
       INSERT INTO visit_questions (id, recorded_at, effective_at, ingested_at, payload_json)
       SELECT 'vq-'||${pad}, ${iso(2)}, ${iso(2)}, ${iso(2)},
         '{"id":"vq-'||${pad}||'","appointmentId":"appt-'||${pad}||'"}'
       FROM seq`,
      [perKind],
    );
    await tx.execute(
      `WITH RECURSIVE seq(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM seq WHERE i + 1 < ?)
       INSERT INTO symptom_entries (id, recorded_at, effective_at, ingested_at, payload_json)
       SELECT 'sym-'||${pad}, ${iso(2)}, ${iso(2)}, ${iso(2)},
         '{"id":"sym-'||i||'","startedAt":"'||${iso(2)}||'"}'
       FROM seq`,
      [perKind],
    );
    await tx.execute(
      `WITH RECURSIVE seq(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM seq WHERE i + 1 < ?)
       INSERT INTO conversation_artifacts (id, session_id, created_at, result_json)
       SELECT 'conv-'||${pad}, 'sess-1', ${iso(3)},
         '{"id":"conv-'||${pad}||'","sessionId":"sess-1","status":"complete","entryIntent":"possibilities","answer":"Synthetic","createdAt":"'||${iso(3)}||'"}'
       FROM seq`,
      [perKind],
    );
    await tx.execute(
      `WITH RECURSIVE seq(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM seq WHERE i + 1 < ?)
       INSERT INTO conversation_requests (id, session_id, session_version, question, created_at, status)
       SELECT 'conv-'||${pad}, 'sess-1', 1, 'Synthetic?', ${iso(3)}, 'completed'
       FROM seq`,
      [perKind],
    );
    await tx.execute(
      `WITH RECURSIVE seq(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM seq WHERE i + 1 < ?)
       INSERT INTO conversation_completions (request_id, session_id, message_id)
       SELECT 'conv-'||${pad}, 'sess-1', 'conv-'||${pad}
       FROM seq`,
      [perKind],
    );
    await tx.execute(
      `WITH RECURSIVE seq(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM seq WHERE i + 1 < ?)
       INSERT INTO manual_history_entries (id, entry_kind, date_known, recorded_at, ingested_at, payload_json)
       SELECT ?||${pad}, 'note', 0, ${iso(4)}, ${iso(4)}, '{}'
       FROM seq`,
      [perKind, localConversationMemoryIdPrefix],
    );
    await tx.execute(
      `WITH RECURSIVE seq(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM seq WHERE i + 1 < ?)
       INSERT INTO agent_memory_records (id, record_json, recent_metadata_version, recent_created_at_ms, recent_legacy_pending)
       SELECT 'mem-'||${pad},
         '{"id":"mem-'||${pad}||'","text":"Memory","vector":[1],"tags":[],"entities":[],"importance":0.5,"createdAt":'||((${baseSec}+i*5+5)*1000)||',"reinforcements":0,"meta":{"memoryKey":"mem-'||${pad}||'","kind":"preference","provenance":{"sourceIds":[],"reviewState":"user_confirmed"}}}',
         1, (${baseSec} + i * 5 + 5) * 1000, 0
       FROM seq`,
      [perKind],
    );
    // Every summary covers a symptom period, so its deletion check runs.
    await tx.execute(
      "INSERT INTO symptom_summary_periods SELECT id, 'symptoms', '0', '9' FROM symptom_summary_runs",
    );
  });

  await settleAllRecentCatalogIndexes(fixture.database);
  return fixture;
}
