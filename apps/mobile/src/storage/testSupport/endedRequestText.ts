import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { readSavedLocalMemoryDatabase } from '../../memory/savedLocalMemories';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import { aliasProtectedReadEpoch } from '../protectedReadEpoch';
import { contents, launch, secret, tablesWithText } from './deletedMemoryText';

type Storage = ReturnType<typeof createConversationArtifactStorage>;
const interrupted =
  (
    status: 'interrupted' | 'cancelled',
    reason?: 'provider-failed' | 'user-stopped' | 'expired',
  ) =>
  (storage: Storage) =>
    storage.interruptRequest('request', 'session', 0, status, reason);

/** Every end of a running answer, as the conversation records it. */
export const endings: Record<
  string,
  (
    storage: Storage,
    request: { question: string; createdAt: string },
  ) => Promise<unknown>
> = {
  completed: (storage, request) =>
    storage.append({
      ...request,
      id: 'request',
      sessionId: 'session',
      status: 'complete',
      answer: 'Synthetic',
      providerId: 'provider',
      modelId: 'model',
      sources: [],
      citations: [],
    }),
  failed: interrupted('interrupted', 'provider-failed'),
  stopped: interrupted('interrupted', 'user-stopped'),
  cancelled: interrupted('cancelled'),
  'timed out': interrupted('interrupted', 'expired'),
};

/** The same database, with a look at each statement and what it returned. */
export function watched(
  database: SqlDatabase,
  look: (
    rows: readonly unknown[],
    executor: SqlExecutor,
  ) => Promise<void> | void,
): SqlDatabase {
  const watch = (executor: SqlExecutor): SqlExecutor['execute'] =>
    async function execute(sql, parameters) {
      const result = await executor.execute(sql, parameters);
      await look(result.rows, executor);
      return result;
    };
  const own: SqlDatabase = {
    ...database,
    execute: watch(database),
    transaction: work =>
      database.transaction(tx => work({ ...tx, execute: watch(tx) })),
  };
  aliasProtectedReadEpoch(database, own);
  return own;
}

const hasText = (value: unknown) =>
  (JSON.stringify(value) ?? '').includes(secret);

/** End the running request, and return the tables that hold the text at the
 * statement that recorded the end, before its transaction is over. */
export async function textAtEnd(database: SqlDatabase, ending: string) {
  const { rows } = await database.execute(
    "SELECT question, created_at FROM conversation_requests WHERE id = 'request'",
  );
  let tables: string[] | undefined;
  await endings[ending]!(
    createConversationArtifactStorage(
      watched(database, async (_rows, executor) => {
        if (tables) return;
        const request = await executor.execute(
          "SELECT status FROM conversation_requests WHERE id = 'request'",
        );
        if (request.rows[0]?.status !== 'active')
          tables = await tablesWithText(executor);
      }),
    ),
    {
      question: String(rows[0]?.question),
      createdAt: String(rows[0]?.created_at),
    },
  );
  return tables ?? ['the request did not end'];
}

/** Open the database as the app does after it was killed. No request can
 * continue yet, and nothing opened a conversation. */
export async function textAfterLaunch(database: SqlDatabase) {
  const found: string[] = [];
  await launch(
    watched(database, rows => {
      if (hasText(rows)) found.push('read at startup');
    }),
  );
  return [...found, ...(await tablesWithText(database))];
}

/** Each stored row with the text, by the columns that identify it. */
export const placesWithText = async (database: SqlDatabase) =>
  placesHoldingText(await contents(database));
export const placesHoldingText = (all: Record<string, unknown[]>) =>
  Object.entries(all).flatMap(([table, rows]) =>
    table === 'manual_history_entries'
      ? []
      : (rows as Record<string, unknown>[])
          .filter(hasText)
          .map(row =>
            JSON.stringify([
              table,
              row.request_id ?? row.id,
              row.operation_id ?? null,
            ]),
          ),
  );

/** What the screens read while the request runs, also what they would show. */
export async function shownText(database: SqlDatabase) {
  const found: string[] = [];
  const watching = watched(database, rows => {
    if (hasText(rows)) found.push('read for a screen');
  });
  const storage = createConversationArtifactStorage(watching);
  const lease = {
    requestId: 'request',
    sessionId: 'session',
    sessionVersion: 0,
  };
  const shown = [
    await readSavedLocalMemoryDatabase(watching, () => true),
    await storage.readSessionPresentationMany('session', 0, ['request']),
    await storage.readInterruptedPreview(lease),
    await storage.list('session'),
    await storage.listSavedGeneratedReportReferences(),
  ];
  return hasText(shown) ? [...found, 'shown'] : found;
}
