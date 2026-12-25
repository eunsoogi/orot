/** Synthetic conversations of several models and app versions, and an oracle
 * that lists every stored row on its own. */
import type { SqlDatabase } from '@orot/storage';
import { createDailyReportIdentity } from '@orot/domain';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import type {
  JoinedTimelineCursor,
  JoinedTimelineItem,
} from '../conversationJoinedTimeline';

export type JoinedStorage = ReturnType<
  typeof createConversationArtifactStorage
>;
export const modelA = { providerId: 'synthetic', modelId: 'a' };
export const modelB = { providerId: 'synthetic', modelId: 'b' };
export const minute = (value: number) =>
  new Date(Date.UTC(2026, 0, 1, 0, value)).toISOString();
export const signal = new AbortController().signal;

type TurnStatus = 'complete' | 'partial' | 'interrupted' | 'cancelled';
/** Save one turn the way a send does: request first, then its outcome. */
export async function saveTurn(
  storage: JoinedStorage,
  sessionId: string,
  id: string,
  createdAt: string,
  status: TurnStatus = 'complete',
) {
  const question = `Question ${id}`;
  await storage.startRequest({
    id,
    sessionId,
    sessionVersion: 0,
    question,
    createdAt,
  });
  if (status === 'interrupted' || status === 'cancelled')
    return storage.interruptRequest(
      id,
      sessionId,
      0,
      status,
      status === 'interrupted' ? 'process-interrupted' : undefined,
    );
  await storage.append({
    id,
    sessionId,
    createdAt,
    ...modelA,
    status,
    question,
    answer: `Answer ${id}`,
    sources: [],
  });
}

export const photoReplyId = (digit: string) =>
  `photo-reply:${digit.repeat(32)}`;

/** Two conversations of an older version whose times interleave, the newest of
 * them adopted by model A, then model B and model A again. The rows include
 * partial, interrupted, stopped and photo turns, a question without its removed
 * answer, cards, call ends, and equal times inside one conversation and across conversations. */
export async function seedJoinedConversations(database: SqlDatabase) {
  const storage = createConversationArtifactStorage(database);
  const generation = await storage.currentGeneration();
  await storage.createSession('old-1', generation);
  await storage.createSession('old-2', generation);
  const statuses: TurnStatus[] = [
    'complete',
    'partial',
    'complete',
    'interrupted',
    'cancelled',
  ];
  for (let i = 0; i < 24; i++)
    await saveTurn(
      storage,
      i % 2 ? 'old-1' : 'old-2',
      `old-${i}`,
      minute(i),
      statuses[i % 5],
    );
  const epochs: string[] = [];
  let at = 30;
  for (const [index, model] of [modelA, modelB, modelA].entries()) {
    const session = await storage.continuousSession(
      model,
      `epoch-${index}`,
      minute(at),
      signal,
    );
    epochs.push(session.id);
    for (let i = 0; i < 12; i++)
      await saveTurn(
        storage,
        session.id,
        `epoch-${index}-${i}`,
        minute(at++),
        statuses[i % 5],
      );
    await storage.writeDirectPhotoReply(
      session.id,
      0,
      {
        id: photoReplyId(String(index)),
        createdAt: minute(at - 1),
        text: 'Synthetic photo answer',
        photoCount: 2,
      },
      () => true,
    );
    // The same card id exists in every conversation.
    await storage.writeTaskCard({
      sessionId: session.id,
      sessionVersion: 0,
      id: 'daily-report:2026-01-01',
      createdAt: minute(at),
      expectedRevision: null,
      task: {
        kind: 'daily_report',
        identity: createDailyReportIdentity('2026-01-01', 'UTC'),
        reminder: true,
      },
    });
    await storage.writeTaskCard({
      sessionId: session.id,
      sessionVersion: 0,
      id: `voice-end:live-${index}-1`,
      createdAt: minute(at++),
      expectedRevision: null,
      task: { kind: 'voice_end', durationSeconds: 5 },
    });
  }
  // The answer of this question was removed; what the person wrote stays.
  await database.execute(
    "INSERT INTO conversation_deleted_artifacts (id) VALUES ('asked')",
  );
  await database.execute(
    'INSERT INTO conversation_removed_material_questions (id, session_id, generation, created_at, question) VALUES (?, ?, ?, ?, ?)',
    ['asked', 'old-2', generation, minute(at), 'Synthetic question'],
  );
  // Two conversations hold a row at the same instant, once even the same card.
  for (const sessionId of [epochs[0]!, epochs[2]!])
    await storage.writeTaskCard({
      sessionId,
      sessionVersion: 0,
      id: 'daily-report:2026-01-02',
      createdAt: minute(at),
      expectedRevision: null,
      task: {
        kind: 'daily_report',
        identity: createDailyReportIdentity('2026-01-02', 'UTC'),
        reminder: true,
      },
    });
  await saveTurn(storage, 'old-2', 'zz-same', minute(at));
  await saveTurn(storage, epochs[2]!, 'aa-same', minute(at));
  return { storage, generation, epochs };
}

const rowTables = {
  conversation_artifacts: 'turn',
  conversation_direct_photo_replies: 'turn',
  conversation_removed_material_questions: 'turn',
  conversation_requests: 'turn',
  conversation_task_cards: 'task',
  conversation_voice_end_markers: 'task',
} as const;

/** Every stored row, read table by table and sorted here. A request with an
 * answer is the same turn, and a stopped request holds no text. */
export async function storedRows(database: SqlDatabase) {
  const found = new Map<string, string[]>();
  for (const [table, kind] of Object.entries(rowTables)) {
    const { rows } = await database.execute(`SELECT * FROM ${table}`);
    for (const row of rows) {
      if (row.status === 'cancelled') continue;
      const entry = [row.created_at, row.id, kind, row.session_id].map(String);
      found.set([entry[1], entry[2], entry[3]].join('|'), entry);
    }
  }
  return [...found.values()]
    .sort((left, right) => {
      const field = left.findIndex((value, index) => value !== right[index]);
      return left[field]! < right[field]! ? 1 : -1;
    })
    .map(entry => entry.join('|'));
}

export const rowName = (item: JoinedTimelineItem) =>
  [item.createdAt, item.id, item.kind, item.sessionId].join('|');

/** Page back from the current conversation to the oldest stored row. */
export async function joinedPages(storage: JoinedStorage, limit?: number) {
  const pages: Awaited<ReturnType<JoinedStorage['listJoinedTimeline']>>[] = [];
  let cursor: JoinedTimelineCursor | undefined;
  do {
    const page = await storage.listJoinedTimeline(cursor, limit);
    pages.push(page);
    cursor = page.nextCursor ?? undefined;
  } while (cursor && pages.length < 2_000);
  return pages;
}

/** Row count and content hash of every conversation table. */
export async function conversationTableHashes(database: SqlDatabase) {
  const { rows } = await database.execute(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'conversation%' ORDER BY name",
  );
  const hashes: Record<string, string> = {};
  for (const { name } of rows) {
    const content = (await database.execute(`SELECT * FROM "${String(name)}"`))
      .rows;
    hashes[String(name)] =
      `${content.length}:${fingerprint(content.map(row => JSON.stringify(row)).sort())}`;
  }
  return hashes;
}

/** Count every statement a read runs, inside and outside transactions. */
export function countStatements(database: SqlDatabase) {
  const counter = { statements: 0, sql: [] as string[] };
  const counted =
    (execute: SqlDatabase['execute']): SqlDatabase['execute'] =>
    (sql, bindings) => {
      counter.statements++;
      counter.sql.push(sql);
      return execute(sql, bindings);
    };
  const observed: SqlDatabase = {
    ...database,
    execute: counted(database.execute),
    transaction: work =>
      database.transaction(tx =>
        work({ ...tx, execute: counted(tx.execute.bind(tx)) }),
      ),
  };
  return { database: observed, counter };
}
