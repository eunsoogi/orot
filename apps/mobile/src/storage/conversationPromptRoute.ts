import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import {
  PROMPT_CHECKPOINT_TABLE as checkpoints,
  PROMPT_ROUTE_TABLE as routes,
} from './conversationPromptCheckpointSchema';
import {
  MAX_PROMPT_CHECKPOINT_ROUTE_KEY_LENGTH,
  type PromptCheckpointInput,
} from './conversationPromptTurns';
import { PROTECTED_PROMPT_OWNER_SQL } from './protectedPromptHistory';

type Route = Pick<PromptCheckpointInput, 'sessionId' | 'version' | 'routeKey'>;
const match = 'session_id=? AND session_version=? AND route_key=?';
const values = (route: Route) => [
  route.sessionId,
  route.version,
  route.routeKey,
];

async function generationOf(tx: SqlExecutor, route: Route) {
  const { rows } = await tx.execute(
    `SELECT generation FROM ${routes} WHERE ${match}`,
    values(route),
  );
  const generation = rows[0]?.generation;
  return typeof generation === 'string' ? generation : null;
}

/** The predicate is part of the INSERT itself. A standalone storage writer
 * without a selection can never overwrite a session owned by a live route. */
export function promptPublicationGuard(route: Route, generation?: string) {
  return generation === undefined
    ? {
        sql: `NOT EXISTS (SELECT 1 FROM ${routes} WHERE session_id=?)`,
        args: [route.sessionId],
      }
    : {
        sql: `EXISTS (SELECT 1 FROM ${routes} WHERE ${match} AND generation=?)`,
        args: [...values(route), generation],
      };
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
        let generation = await generationOf(tx, route);
        if (!generation) {
          await tx.execute(`DELETE FROM ${checkpoints} WHERE session_id=?`, [
            route.sessionId,
          ]);
          await tx.execute(
            `INSERT OR REPLACE INTO ${routes} (session_id, session_version, route_key) VALUES (?, ?, ?)`,
            values(route),
          );
          generation = await generationOf(tx, route);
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
        (await generationOf(database, route)) === generation &&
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
