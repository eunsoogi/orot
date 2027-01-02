import '../../../test-support/mocks/deviceKeychain';
import { pairRows } from '../../../test-support/pairRows';
import { readClosedToModelUse } from '../closedToModelUse';
import { savedReportAccessWithdrawnBatch } from '../savedReportDisplayAccess';
import { setup } from '../testSupport/conversationHistoryDisplayFixture';
import {
  answersBefore,
  closingReasonNames,
  hasClosedTurn,
  places,
  shownAnswers,
  storedRows,
  turnAt,
  turnText,
  type ClosingReason,
} from '../testSupport/closedAnswers';
import type { Place } from '../testSupport/closingReasons';

const { signal } = new AbortController();
const readers = async (f: Awaited<ReturnType<typeof answersBefore>>) => {
  const { storage } = f;
  const recheck = [];
  for (const [i, id] of places.entries())
    if (
      await storage.protectedPromptHistoryIsCurrent(
        'selected',
        0,
        [{ id, createdAt: turnAt(i + 1) }],
        signal,
      )
    )
      recheck.push(id);
  const ids = (turns: readonly { id: string }[] | null) =>
    turns!.map(({ id }) => id).filter(id => id !== 'base');
  return {
    latest: ids(
      await storage.readProtectedPromptHistory('selected', 0, [], signal),
    ),
    named: ids(
      await storage.readProtectedPromptHistory(
        'selected',
        0,
        places,
        signal,
        false,
      ),
    ),
    session: ids(
      await storage.readEligiblePromptSession('selected', 0, signal),
    ),
    recheck,
  };
};

const rows: (readonly [ClosingReason, Place])[] = [
  ...pairRows(closingReasonNames, places),
  // The only row that leaves no closed turn, so `hasClosedTurns` is false.
  ['answer itself deleted', 'own'],
  // No answer stays on the screen.
  ['earlier answer rewritten', 'far'],
];

test.each(rows)(
  '%s: the %s answer and those built on it',
  async (reason, place) => {
    const f = await answersBefore(reason, place);
    try {
      const same = (ids: readonly string[]) => ({
        latest: ids,
        named: ids,
        session: ids,
        recheck: ids,
      });
      // Open answers are history as before.
      expect(await readers(f)).toEqual(same(places));
      expect(await readClosedToModelUse(f.db, places)).toEqual(new Set());
      await f.closeNow();
      const shown = await shownAnswers(f);
      const stored = await storedRows(f.db);
      const open = places.slice(0, places.indexOf(place));
      expect(await readers(f)).toEqual(same(open));
      const closed = await readClosedToModelUse(f.db, places);
      for (const id of open) expect(closed.has(id)).toBe(false);
      // Nothing that the existing check for new use refuses is read.
      await f.db.transaction(async tx => {
        for (const id of await savedReportAccessWithdrawnBatch(tx, places))
          expect(closed.has(id)).toBe(true);
      });
      const window = await f.storage.readProtectedPromptHistoryWindow(
        'selected',
        0,
        [],
        signal,
      );
      expect(window!.hasClosedTurns).toBe(await hasClosedTurn(f.db, open));
      // Reading for a model changes neither the screen nor a stored row.
      expect(await shownAnswers(f)).toEqual(shown);
      expect(await storedRows(f.db)).toBe(stored);
    } finally {
      f.close();
    }
  },
);

test('an edited record closes every answer built on the answer that cited it', async () => {
  const f = await answersBefore('cited record edited', 'far');
  try {
    // Both answers after it were built only on answers, not on the record.
    await f.closeNow();
    expect((await readers(f)).session).toEqual([]);
    expect(await shownAnswers(f)).toEqual([...places]);
  } finally {
    f.close();
  }
});

test('the latest four turns are the latest four open ones', async () => {
  const f = await setup();
  try {
    for (let n = 1; n <= 7; n++)
      await f.save(`t${n}`, { createdAt: turnAt(n), ...turnText(`t${n}`) });
    for (const id of ['t5', 't7'])
      await f.db.execute(
        "INSERT INTO conversation_artifact_sources (artifact_id, record_kind, record_id) VALUES (?, 'generated_research', 'research-77')",
        [id],
      );
    const window = await f.storage.readProtectedPromptHistoryWindow(
      'selected',
      0,
      [],
      signal,
    );
    expect(window!.turns.map(({ id }) => id)).toEqual(['t2', 't3', 't4', 't6']);
    expect(window).toMatchObject({
      hasOlderEligibleTurns: true,
      hasClosedTurns: true,
    });
  } finally {
    f.close();
  }
});
