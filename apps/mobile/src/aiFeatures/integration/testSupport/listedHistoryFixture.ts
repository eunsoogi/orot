/** Synthetic saved conversations on migrated host SQLite for History tests (#4058). */
import type { SqlDatabase, SqlValue } from '@orot/storage';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { createConversationSessionOptions } from '../conversationSessionOptions';
import { createConversationSessions } from '../../../ragConversation/conversationSessions';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { localData } from './featureServiceFixtures';
import type { AiFeatureLocalData } from '../localData';

/** Record every statement, including those inside transactions. */
export function recordSql(database: SqlDatabase) {
  const sql: string[] = [];
  const originals = {
    execute: database.execute,
    transaction: database.transaction,
  };
  const execute = database.execute.bind(database);
  const transaction = database.transaction.bind(database);
  Object.assign(database, {
    execute: (query: string, params?: SqlValue[]) => {
      sql.push(query);
      return execute(query, params);
    },
    transaction: (operation: Parameters<SqlDatabase['transaction']>[0]) =>
      transaction(tx =>
        operation({
          commit: tx.commit.bind(tx),
          rollback: tx.rollback.bind(tx),
          execute: (query: string, params?: SqlValue[]) => {
            sql.push(query);
            return tx.execute(query, params);
          },
        }),
      ),
  });
  return { sql, restore: () => Object.assign(database, originals) };
}

const base = Date.parse('2026-10-01T00:00:00.000Z');
export const time = (minute: number) =>
  new Date(base + minute * 60_000).toISOString();

export async function seed(database: SqlDatabase, sessions: number) {
  const storage = createConversationArtifactStorage(database);
  const generation = await storage.currentGeneration();
  for (let index = 0; index < sessions; index++) {
    const id = `saved-${String(index).padStart(4, '0')}`;
    await storage.createSession(id, generation);
    await storage.append({
      id: `${id}-turn`,
      sessionId: id,
      createdAt: time(index),
      providerId: 'synthetic',
      modelId: 'synthetic',
      status: 'complete',
      question: `private question ${index}`,
      answer: `private answer ${index}`,
      sources: [],
      citations: [],
    });
  }
  return storage;
}

export function sessionsFor(
  storage: ReturnType<typeof createConversationArtifactStorage>,
) {
  const data: AiFeatureLocalData = {
    ...localData([]).data,
    openConversationArtifactStorage: async () => storage,
  };
  return createConversationSessions(
    createConversationSessionOptions({
      loadLocalData: async () => data,
      registry: new LocalEvidenceReferenceRegistry(),
    }),
  );
}

// A statement that reads an answer, a result or other saved content besides
// the question that titles a row. An existence probe (`SELECT 1 ...`) reads none.
export const contentReads = (sql: readonly string[]) =>
  sql.filter(
    query =>
      /result_json|reply_text|task_json|event_json|\banswer\b/u.test(query) &&
      /^\s*SELECT/iu.test(query) &&
      !/^\s*SELECT 1 /u.test(query),
  );

/** Save one question the way the app does: a request, then its answer. */
export async function saveTurn(
  storage: ReturnType<typeof createConversationArtifactStorage>,
  sessionId: string,
  id: string,
  minute: number,
  question: string,
) {
  await storage.startRequest({
    id,
    question,
    createdAt: time(minute),
    sessionId,
    sessionVersion: 0,
  });
  await storage.append({
    id,
    sessionId,
    createdAt: time(minute),
    providerId: 'synthetic',
    modelId: 'synthetic',
    status: 'complete',
    question,
    answer: `answer to ${question}`,
    sources: [],
    citations: [],
  });
}
