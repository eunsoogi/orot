import type { SqlDatabase, SqlExecutor, SqlValue } from '@orot/storage';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import { conversationRequestIndexDefinitions } from '../conversationRequestSchema';
import { listConversationSessionPage } from '../conversationSessionPages';
import { recording } from './schemaReuseTrace';

export type RecordedStatement = { sql: string; parameters: unknown[] };

export const conversationRequestIndexNames =
  conversationRequestIndexDefinitions.map(
    sql => /INDEX IF NOT EXISTS (\w+)/u.exec(sql)![1]!,
  );

const states = [
  'active',
  'interrupted',
  'cancelled',
  'completed',
  'local',
] as const;

/** Each session holds every request state through the production storage API,
 * with repeated timestamps so tie ordering is compared as well. */
export async function seedConversationRequestSessions(
  database: SqlDatabase,
  sessions: number,
) {
  const storage = createConversationArtifactStorage(database);
  const generation = await storage.currentGeneration();
  for (let s = 0; s < sessions; s++) {
    const sessionId = `session-${s}`;
    await storage.createSession(sessionId, generation);
    for (let i = 0; i < states.length * 2; i++) {
      const state = states[i % states.length]!;
      const request = {
        id: `${sessionId}-request-${i}`,
        sessionId,
        sessionVersion: 0,
        question: `Synthetic question ${i}`,
        createdAt: `2026-11-0${1 + (i % 3)}T00:00:00.000Z`,
      };
      await storage.startRequest(request);
      if (state === 'interrupted' || state === 'cancelled')
        await storage.interruptRequest(request.id, sessionId, 0, state);
      if (state === 'completed')
        await storage.append({
          ...request,
          providerId: 'synthetic',
          modelId: 'synthetic',
          status: 'complete',
          answer: 'Synthetic answer',
          sources: [],
        });
      if (state === 'local')
        await storage.completeLocalClarification({
          ...request,
          version: 0,
          display: {
            initialResponse: { callId: 'reviewed', text: 'Synthetic opening.' },
          },
          current: () => true,
          signal: new AbortController().signal,
        });
    }
  }
}

/** The exact statements the timeline (plain and display), session list page and
 * saved-history presentation readers send for `session-1`, in that order. */
export async function sessionReaderStatements(database: SqlDatabase) {
  const trace = recording(database);
  const storage = createConversationArtifactStorage(trace.facade);
  const page = await storage.listTimeline('session-1', 0);
  await storage.listTimeline('session-1', 0, undefined, 10, true);
  await listConversationSessionPage(trace.facade);
  await storage.readSessionPresentationMany(
    'session-1',
    0,
    page.items.map(item => item.id),
  );
  return trace.calls.filter(
    each =>
      /(?:FROM|JOIN) conversation_requests/u.test(each.sql) &&
      /WITH candidates|MAX\(a\.created_at\)|LEFT JOIN conversation_requests r ON r\.id = a\.id/u.test(
        each.sql,
      ),
  );
}

/** EXPLAIN QUERY PLAN omits trigger programs, so plan their installed bodies. */
export async function sessionCleanupTriggerStatements(database: SqlExecutor) {
  const { rows } = await database.execute(
    "SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name IN ('conversation_requests_session_removed', 'conversation_completion_answer_removed') ORDER BY name",
  );
  return rows.flatMap(row =>
    /BEGIN([\s\S]*)END$/u
      .exec(String(row.sql))![1]!
      .split(';')
      .map(each => each.trim())
      .filter(Boolean)
      .map((each): RecordedStatement => ({
        sql: each.replace(/OLD\.\w+/gu, '?'),
        parameters: [...each.matchAll(/OLD\.\w+/gu)].map(() => 'session-1'),
      })),
  );
}

export async function queryPlan(
  database: SqlExecutor,
  statement: RecordedStatement,
) {
  const { rows } = await database.execute(
    `EXPLAIN QUERY PLAN ${statement.sql}`,
    statement.parameters as SqlValue[],
  );
  return rows.map(row => String(row.detail));
}

export async function installedConversationRequestIndexes(
  database: SqlExecutor,
) {
  const { rows } = await database.execute(
    `SELECT name FROM sqlite_master WHERE type = 'index' AND name IN (${conversationRequestIndexNames
      .map(() => '?')
      .join(', ')}) ORDER BY name`,
    conversationRequestIndexNames,
  );
  return rows.map(row => String(row.name));
}

export async function conversationRequestRows(database: SqlExecutor) {
  return [
    (await database.execute('SELECT * FROM conversation_requests ORDER BY id'))
      .rows,
    (
      await database.execute(
        'SELECT * FROM conversation_completions ORDER BY request_id',
      )
    ).rows,
  ];
}
