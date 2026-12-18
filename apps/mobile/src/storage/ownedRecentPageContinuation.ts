import type { SqlDatabase } from '@orot/storage';

type Position = Readonly<{ key: string; createdAt: string }>;
type Owner = Readonly<{
  database: SqlDatabase;
  scope: object;
  current: () => boolean;
}>;
type Receipt = Owner & { cursor: Position };

/** A continuation carries the original read owner, not a new permission to
 * read whichever storage a later request resolves. Never serialize these. */
export function createOwnedRecentPageContinuation<Row extends Position>(
  unavailable: () => Error,
) {
  const rows = new WeakMap<Row, Receipt>();
  const issued = new WeakMap<Position, Receipt>();

  return {
    bind(row: Row, { database, scope, current }: Owner) {
      let retired = false;
      rows.set(row, {
        database,
        scope,
        current: () => {
          if (retired) return false;
          try {
            if (current()) return true;
          } catch {
            // An unavailable owner cannot be reacquired by this receipt.
          }
          retired = true;
          return false;
        },
        cursor: Object.freeze({ key: row.key, createdAt: row.createdAt }),
      });
    },
    isRowCurrent(row: Row) {
      return rows.get(row)?.current() === true;
    },
    cursorForPageRow(row: Row) {
      const receipt = rows.get(row);
      if (!receipt?.current()) return null;
      issued.set(receipt.cursor, receipt);
      return receipt.cursor;
    },
    requireOwnedCursor(
      before: Position | undefined,
      scope?: object,
    ): Owner | undefined {
      if (!before) return;
      const receipt = issued.get(before);
      if (
        !receipt ||
        (scope !== undefined && receipt.scope !== scope) ||
        !receipt.current()
      )
        throw unavailable();
      return receipt;
    },
  };
}
