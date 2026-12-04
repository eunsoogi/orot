import type { SqlDatabase } from '@orot/storage';
import {
  BoundReadWitnessUnavailable,
  guardedBoundTransaction,
  type BoundReadResultWitness,
} from './boundReadResultWitness';

export type RecentSettledRole = 'media' | 'material';
export type RecentSettledFrontier = Readonly<{
  head?: Readonly<{ key: string; createdAt: string }>;
  tail?: Readonly<{ key: string; createdAt: string }>;
  more: boolean;
  positions: readonly Readonly<{ key: string; createdAt: string }>[];
}>;

type StampOwner = { database: SqlDatabase; witness: BoundReadResultWitness };
const publishedStamps = new WeakMap<object, StampOwner>();

/** No rows, bodies or locators. A receipt cannot authorize an active read on its own. */
export function settleRecentPublication(
  database: SqlDatabase,
  request: BoundReadResultWitness,
  role: RecentSettledRole,
  rows: readonly Readonly<{ key: string; createdAt: string }>[],
  more: boolean,
  owner: () => boolean,
) {
  if ((!rows.length && more) || !owner()) return;
  const witness = request.forkSettled(owner);
  if (!witness) return;
  const head = rows[0];
  const tail = rows.at(-1);
  const same = (
    left: typeof head | undefined,
    right: typeof head | undefined,
  ) => left?.key === right?.key && left?.createdAt === right?.createdAt;
  const position = (row: typeof head | undefined) =>
    row && Object.freeze({ key: row.key, createdAt: row.createdAt });
  const frontier: RecentSettledFrontier = Object.freeze({
    head: position(head),
    tail: position(tail),
    more,
    positions: Object.freeze(
      rows.map(row =>
        Object.freeze({ key: row.key, createdAt: row.createdAt }),
      ),
    ),
  });
  const receipt = Object.freeze({
    role,
    frontier,
    async readmit(
      expectedRole: RecentSettledRole,
      expected: RecentSettledFrontier,
      active: () => boolean,
    ) {
      const current = () => active() && witness.current();
      if (
        role !== expectedRole ||
        more !== expected.more ||
        !same(frontier.head, expected.head) ||
        !same(frontier.tail, expected.tail) ||
        frontier.positions.length !== expected.positions.length ||
        !frontier.positions.every((value, index) =>
          same(value, expected.positions[index]),
        ) ||
        !current()
      )
        return false;
      try {
        await guardedBoundTransaction(
          database,
          witness,
          async () => {
            if (!current()) throw new BoundReadWitnessUnavailable();
          },
          sql => ({
            execute(statement, parameters) {
              if (!current()) throw new BoundReadWitnessUnavailable();
              return sql.execute(statement, parameters);
            },
          }),
        );
        return current();
      } catch {
        return false;
      }
    },
    current: witness.current,
    beforeRetire: witness.beforeRetire,
    dispose: witness.dispose,
  });
  publishedStamps.set(receipt, { database, witness });
  return receipt;
}
