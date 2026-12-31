/** Statements that one connection keeps when no other limit is given. */
export const keptStatements: number;

/**
 * Replaces `connection.prepare(sql)` in a test database that runs every call
 * through a prepared statement. The same SQL text on the same connection gets
 * the same statement while it is among the last `limit` texts.
 *
 * Node frees a statement only when its garbage collector runs, and the
 * collector does not see that memory, so a new statement for every small write
 * fills the machine. The module is plain JavaScript because worker threads load
 * it without the Jest transform.
 *
 * Call `all` or `run` at once and do not keep the statement: another call with
 * the same text resets it. Do not use it with `iterate`, or in a test that
 * measures preparation.
 */
export function reuseStatements<Statement>(
  connection: { prepare(sql: string): Statement },
  limit?: number,
): (sql: string) => Statement;
