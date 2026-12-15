import type { SqlDatabase, SqlExecutor, SqlValue } from '@orot/storage';
import {
  PROMPT_CHECKPOINT_TABLE as checkpoints,
  PROMPT_ROUTE_TABLE as routes,
} from './conversationPromptCheckpointSchema';
import {
  MAX_PROMPT_CHECKPOINT_ROUTE_KEY_LENGTH,
  type PromptCheckpointInput,
  type PromptCheckpointPlan,
} from './conversationPromptTurns';
import { PROTECTED_PROMPT_OWNER_SQL } from './protectedPromptHistory';

type Route = Pick<PromptCheckpointInput, 'sessionId' | 'version' | 'routeKey'>;
const match = 'session_id=? AND session_version=? AND route_key=?';
const values = (route: Route) => [
  route.sessionId,
  route.version,
  route.routeKey,
];

export async function promptRouteGeneration(tx: SqlExecutor, route: Route) {
  const { rows } = await tx.execute(
    `SELECT generation FROM ${routes} WHERE ${match}`,
    values(route),
  );
  const generation = rows[0]?.generation;
  return typeof generation === 'string' ? generation : null;
}

const fields = [
  'covered_count',
  'cutoff_created_at',
  'cutoff_id',
  'covered_json',
  'payload_kind',
  'payload',
  'created_at',
] as const;
const columns = ['session_id', 'session_version', 'route_key', ...fields];
export const promptCheckpointReadSql = `SELECT session_version, ${fields.join(', ')}
  FROM ${checkpoints} WHERE session_id=? AND route_key=?`;
const insert = `INSERT OR REPLACE INTO ${checkpoints} (${columns.join(', ')})
  SELECT ${columns.map(() => '?').join(', ')}`;

function checkpointValues(input: PromptCheckpointInput): SqlValue[] {
  const cutoff = input.prefix.entries[input.prefix.count - 1]!;
  return [
    ...values(input),
    input.prefix.count,
    cutoff.createdAt,
    cutoff.id,
    JSON.stringify(input.prefix.entries),
    input.payloadKind,
    input.payload,
    input.createdAt,
  ];
}

/** Compare the exact planning row (or its absence) in the INSERT itself.
 * A route generation survives same-route writes, and neither a timestamp
 * nor a prefix length alone identifies the summary that was extended. */
export function promptCheckpointWrite(
  input: PromptCheckpointInput,
  plan?: PromptCheckpointPlan,
) {
  const args = checkpointValues(input);
  if (!plan) {
    // Unbound writers cannot overwrite a session owned by a live route.
    return {
      sql: `${insert} WHERE NOT EXISTS (SELECT 1 FROM ${routes} WHERE session_id=?)`,
      args: [...args, input.sessionId],
    };
  }
  const selected = `EXISTS (SELECT 1 FROM ${routes} WHERE ${match} AND generation=?)`;
  args.push(...values(input), plan.generation);
  const { previous } = plan;
  const expected = previous
    ? `EXISTS (SELECT 1 FROM ${checkpoints} WHERE ${match} AND ${fields.map(c => `${c}=?`).join(' AND ')})`
    : `NOT EXISTS (SELECT 1 FROM ${checkpoints} WHERE session_id=? AND route_key=?)`;
  if (previous)
    args.push(
      ...values(input),
      ...fields.map(field => previous[field] ?? null),
    );
  else args.push(input.sessionId, input.routeKey);
  return { sql: `${insert} WHERE ${selected} AND ${expected}`, args };
}

export function createPromptRouteStorage(
  database: SqlDatabase,
  ready: () => Promise<boolean>,
  isCurrent: () => boolean,
) {
  return {
    /** Acquire once per binding. Selecting a different provider, model or
     * credential removes every old summary in the same transaction. This
     * also retires unbound rows from databases predating route generations. */
    async selectPromptRoute(
      route: Route,
      signal: AbortSignal,
    ): Promise<string | null> {
      if (
        signal.aborted ||
        typeof route.routeKey !== 'string' ||
        !route.routeKey ||
        route.routeKey.length > MAX_PROMPT_CHECKPOINT_ROUTE_KEY_LENGTH ||
        !(await ready())
      )
        return null;
      let selected: string | null = null;
      await database.transaction(async tx => {
        if (signal.aborted || !isCurrent()) return;
        const owner = await tx.execute(PROTECTED_PROMPT_OWNER_SQL, [
          route.sessionId,
          route.version,
        ]);
        if (!owner.rows.length) return;
        let generation = await promptRouteGeneration(tx, route);
        if (!generation) {
          await tx.execute(`DELETE FROM ${checkpoints} WHERE session_id=?`, [
            route.sessionId,
          ]);
          await tx.execute(
            `INSERT OR REPLACE INTO ${routes} (session_id, session_version, route_key) VALUES (?, ?, ?)`,
            values(route),
          );
          generation = await promptRouteGeneration(tx, route);
        }
        if (!generation || signal.aborted || !isCurrent()) {
          tx.rollback();
          return;
        }
        tx.commit();
        selected = generation;
      });
      return selected;
    },

    /** Follow-up reads may only verify their original selection. They must
     * never claim it again, including after a failed summary or a switch back. */
    async promptRouteIsCurrent(route: Route, generation: string) {
      return (
        isCurrent() &&
        (await promptRouteGeneration(database, route)) === generation &&
        isCurrent()
      );
    },

    /** Retire pending work as well as any already published summaries. */
    async discardPromptCheckpoints(sessionId?: string) {
      if (!(await ready())) return;
      const where = sessionId === undefined ? '' : ' WHERE session_id=?';
      const args = sessionId === undefined ? [] : [sessionId];
      await database.transaction(async tx => {
        await tx.execute(`DELETE FROM ${routes}${where}`, args);
        await tx.execute(`DELETE FROM ${checkpoints}${where}`, args);
        if (isCurrent()) tx.commit();
        else tx.rollback();
      });
    },
  };
}
