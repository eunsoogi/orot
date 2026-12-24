import type { SqlExecutor } from '@orot/storage';
import { savedReportAccessWithdrawn } from './savedReportDisplayAccess';
import { bookmarksKeptForDisplayOnly } from './savedReportSourceEdits';

/** Bookmarks of a conversation answer, whose ID names that answer. */
const answers = new Set(['daily', 'health_summary', 'visit_questions']);

/** The bookmarked originals in `items` that must not be attached to a new
 * question. An attachment sends the saved text to a model, so opening on
 * screen is not enough: a removed ancestor at any distance closes it, also one
 * that an earlier build left without a receipt. */
export async function readBookmarksClosedToQuestions(
  sql: SqlExecutor,
  items: readonly Readonly<{ kind: string; id: string }>[],
): Promise<ReadonlySet<string>> {
  const closed = new Set(await bookmarksKeptForDisplayOnly(sql, items));
  for (const { kind, id } of items)
    if (
      answers.has(kind) &&
      !closed.has(id) &&
      (await savedReportAccessWithdrawn(sql, id, false, true))
    )
      closed.add(id);
  return closed;
}
