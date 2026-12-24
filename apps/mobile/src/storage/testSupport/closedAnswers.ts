import type { SqlDatabase } from '@orot/storage';
import {
  closingReasons,
  places,
  turnAt,
  turnText,
  type ClosingReason,
  type Fixture,
  type Place,
  type Reason,
} from './closingReasons';
import { setup } from './conversationHistoryDisplayFixture';

export {
  closingReasonNames,
  places,
  turnAt,
  turnText,
  type ClosingReason,
} from './closingReasons';

/**
 * Three saved answers in one conversation, each built only on the one before
 * it: far <- near <- own. One reason closes `place` (#4624). Synthetic data.
 */
/** The conversation before anything is closed, and the way to close it. */
export async function answersBefore(
  name: ClosingReason,
  place: Place = 'near',
  long: { readonly padding?: number; readonly later?: number } = {},
) {
  const reason: Reason = closingReasons[name];
  const f = await setup();
  // One more open conversation, for a question from elsewhere.
  await f.storage.createSession(
    'elsewhere',
    await f.storage.currentGeneration(),
  );
  const parent = (id: string, minute: number) => ({
    id,
    createdAt: turnAt(minute),
  });
  if (reason.base)
    await f.save('base', { createdAt: turnAt(0), ...turnText('base') });
  const source = await reason.source?.(f);
  for (const [i, id] of places.entries()) {
    const parents = [
      ...(reason.base && id === place ? [parent('base', 0)] : []),
      ...(i ? [parent(places[i - 1]!, i)] : []),
    ];
    const text = turnText(id);
    await f.save(id, {
      createdAt: turnAt(i + 1),
      question: text.question,
      answer: text.answer + '.'.repeat(long.padding ?? 0),
      ...(parents.length ? { historicalDialogueParents: parents } : {}),
      ...(source && id === place
        ? { sources: [source], citations: [source.reference] }
        : {}),
    });
  }
  for (let n = 1; n <= (long.later ?? 0); n++)
    await f.save(`later${n}`, {
      createdAt: turnAt(3 + n),
      ...turnText(`later${n}`),
    });
  return { ...f, closeNow: () => reason.close(f, place) };
}

export async function closedAnswers(name: ClosingReason, place?: Place) {
  const f = await answersBefore(name, place);
  await f.closeNow();
  return f;
}

/** What Conversation shows with its text, in order. */
export async function shownAnswers(f: Pick<Fixture, 'storage'>) {
  const rows = await f.storage.readSessionPresentationMany('selected', 0, [
    ...places,
  ]);
  return places.filter((_, i) => {
    const row = rows[i];
    return row && 'answer' in row;
  });
}

/** Whether the conversation still has a saved turn that is not open: one of
 * the three, or the earlier answer that was rewritten. */
export async function hasClosedTurn(db: SqlDatabase, open: readonly string[]) {
  const { rows } = await db.execute(
    `SELECT 1 FROM conversation_artifacts WHERE session_id = 'selected'
      AND (id NOT IN (SELECT value FROM json_each(?))
        OR json_extract(result_json, '$.answer') = 'REWRITTEN')`,
    [JSON.stringify(['base', ...open])],
  );
  return rows.length > 0;
}

/** Every stored row of every table except the derived prompt summaries, which
 * a send may drop or write again (#4624, decision 13). */
export async function storedRows(db: SqlDatabase) {
  const { rows } = await db.execute(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND sql NOT LIKE 'CREATE VIRTUAL%' ORDER BY name",
  );
  const tables: Record<string, unknown> = {};
  for (const { name } of rows)
    if (
      name !== 'conversation_prompt_checkpoints' &&
      name !== 'conversation_prompt_routes'
    )
      tables[String(name)] = (
        await db.execute(`SELECT * FROM "${String(name)}"`)
      ).rows;
  return JSON.stringify(tables);
}
