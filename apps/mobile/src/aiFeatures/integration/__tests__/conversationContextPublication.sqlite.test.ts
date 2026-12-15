import {
  prepareConversationContext,
  type ConversationContextResult,
} from '@orot/agent-runtime';
import type { SqlDatabase } from '@orot/storage';
import {
  type PromptSession,
  signal,
  withPromptSessionConnections,
} from '../../../storage/testSupport/promptCheckpointSessions';
import { conversationContextHistory } from '../conversationContextHistory';
import {
  gemini,
  ports,
  rows,
  run,
  summary,
} from '../testSupport/conversationContextSelection';

const removeTailTurn = (db: SqlDatabase) =>
  db.execute("INSERT INTO conversation_deleted_artifacts VALUES ('turn-19')");
const saved = (count: number, payload: string) => [
  { route_key: gemini, covered_count: count, payload },
];

function expectTail(
  result: ConversationContextResult,
  numbers: readonly number[],
) {
  const history = conversationContextHistory(result);
  const ids = numbers.map(n => `turn-${n}`);
  expect(history?.historicalDialogueParents.map(t => t.id)).toEqual(ids);
  expect(history?.priorTurns).toEqual(
    ids.map(id => ({
      question: `Synthetic question ${id}`,
      answer: `Synthetic answer ${id}`,
    })),
  );
}

async function expectReuse(
  target: PromptSession,
  db: SqlDatabase,
  count: number,
  tail: readonly number[],
) {
  const text = `fresh-${count}`;
  expect(await rows(db)).toEqual(saved(count, text));
  const summarize = jest.fn();
  const binding = ports(target, gemini, summarize);
  const next = await prepareConversationContext(binding, signal);
  expect(next).toMatchObject({
    mode: 'checkpoint',
    summaryRequests: 0,
    context: { summary: text },
  });
  expect(summarize).not.toHaveBeenCalled();
  expectTail(next, tail);
  const read = await binding.read(signal);
  expect(read).not.toHaveProperty('storedRow');
  expect(read).not.toHaveProperty('generation');
  expect(await rows(db)).toEqual(saved(count, text));
}

// Both requests read the same route generation. The second connection commits
// before the first stub returns, without timers or a second provider attempt.
test.each([
  ['deleted tail turn', 15, [16, 17, 18, 20]],
  ['unchanged transcript', 16, [17, 18, 19, 20]],
  ['new turn', 17, [18, 19, 20, 21]],
] as const)(
  'keeps the newer same-route checkpoint with %s',
  async (change, count, tail) => {
    await withPromptSessionConnections(
      async (first, second, db) => {
        const pending = ports(first, gemini, async input => {
          expect(input.turns).toHaveLength(16);
          if (change === 'deleted tail turn') await removeTailTurn(db);
          if (change === 'new turn') await first.append('turn-21', 21);
          const winner = await run(second, gemini, `fresh-${count}`);
          expect(winner).toMatchObject({
            mode: 'compacted',
            summaryRequests: 1,
          });
          expectTail(winner, tail);
          expect(await rows(db)).toEqual(saved(count, `fresh-${count}`));
          return summary('late-16');
        });
        const late = await prepareConversationContext(pending, signal);
        await expectReuse(second, db, count, tail);
        expect(late).toMatchObject({
          status: 'fallback',
          summaryRequests: 1,
          omittedOlderTurns: true,
        });
        expectTail(late, tail);
      },
      (target, db) => expectReuse(target, db, count, tail),
    );
  },
);

test.each([false, true])(
  'rejects a missing verbatim turn even without a competing writer (new suffix: %s)',
  appended =>
    withPromptSessionConnections(async (first, _second, db) => {
      const pending = ports(first, gemini, async () => {
        await removeTailTurn(db);
        if (appended) await first.append('turn-21', 21);
        return summary('obsolete');
      });
      const late = await prepareConversationContext(pending, signal);
      expect(await rows(db)).toEqual([]);
      expect(late).toMatchObject({ status: 'fallback', summaryRequests: 1 });
      expectTail(late, appended ? [17, 18, 20, 21] : [16, 17, 18, 20]);
    }),
);

test('an append alone still permits publication with the enlarged verbatim suffix', () =>
  withPromptSessionConnections(async (first, second, db) => {
    const pending = ports(
      first,
      gemini,
      async () => {
        await first.append('turn-21', 21);
        return summary('fresh-16');
      },
      5,
    );
    const compacted = await prepareConversationContext(pending, signal);
    expect(compacted).toMatchObject({ mode: 'compacted', summaryRequests: 1 });
    expectTail(compacted, [17, 18, 19, 20, 21]);
    expect(await rows(db)).toEqual(saved(16, 'fresh-16'));
    const reused = await prepareConversationContext(
      ports(second, gemini, jest.fn(), 5),
      signal,
    );
    expect(reused).toMatchObject({ mode: 'checkpoint', summaryRequests: 0 });
  }));

test.each(['extended', 'changed payload', 'removed', 'unchanged'])(
  'an incremental summary can replace only the row it extended (%s)',
  change =>
    withPromptSessionConnections(async (first, second, db) => {
      await run(first, gemini, 'base');
      await first.append('turn-21', 21);
      const pending = ports(first, gemini, async input => {
        expect(Object.keys(input).sort()).toEqual(['previousSummary', 'turns']);
        expect(input.previousSummary).toBe('base');
        expect(input.turns.map(t => t.id)).toEqual(['turn-17']);
        if (change === 'extended') await run(second, gemini, 'fresh-17');
        if (change === 'changed payload')
          await db.execute(
            "UPDATE conversation_prompt_checkpoints SET payload='replacement'",
          );
        if (change === 'removed')
          await db.execute('DELETE FROM conversation_prompt_checkpoints');
        return summary('extension');
      });
      const result = await prepareConversationContext(pending, signal);
      if (change === 'changed payload')
        expect(await rows(db)).toEqual(saved(16, 'replacement'));
      else if (change === 'extended')
        await expectReuse(second, db, 17, [18, 19, 20, 21]);
      else if (change === 'removed') expect(await rows(db)).toEqual([]);
      else expect(await rows(db)).toEqual(saved(17, 'extension'));
      expect(result).toMatchObject({
        status: change === 'unchanged' ? 'ready' : 'fallback',
        summaryRequests: 1,
      });
      expectTail(result, [18, 19, 20, 21]);
    }),
);

test('a whole-session reread preserves the original short-tail row as the expected predecessor', () =>
  withPromptSessionConnections(async (first, second, db) => {
    await run(first, gemini, 'base');
    await removeTailTurn(db);
    const pending = ports(first, gemini, async input => {
      expect(input.previousSummary).toBeUndefined();
      expect(input.turns).toHaveLength(15);
      await run(second, gemini, 'fresh-15');
      return summary('obsolete refresh');
    });
    const late = await prepareConversationContext(pending, signal);
    await expectReuse(second, db, 15, [16, 17, 18, 20]);
    expect(late).toMatchObject({ status: 'fallback', summaryRequests: 1 });
    expectTail(late, [16, 17, 18, 20]);
  }));

test('extends a valid stored prefix even when its JSON has extra whitespace', () =>
  withPromptSessionConnections(async (first, second, db) => {
    await run(first, gemini, 'base');
    await db.execute(
      "UPDATE conversation_prompt_checkpoints SET covered_json=' ' || covered_json",
    );
    await first.append('turn-21', 21);
    const pending = ports(second, gemini, async input => {
      expect(input.previousSummary).toBe('base');
      return summary('fresh-17');
    });
    expect(await prepareConversationContext(pending, signal)).toMatchObject({
      mode: 'compacted',
      summaryRequests: 1,
    });
    await expectReuse(first, db, 17, [18, 19, 20, 21]);
  }));

test('a later read on the binding cannot lend the winning row to a pending summary', () =>
  withPromptSessionConnections(async (first, second, db) => {
    const pending = ports(first, gemini, async () => {
      await run(second, gemini, 'fresh-16');
      expect(await pending.read(signal)).toMatchObject({
        status: 'current',
        payload: 'fresh-16',
      });
      return summary('late-16');
    });
    const late = await prepareConversationContext(pending, signal);
    await expectReuse(second, db, 16, [17, 18, 19, 20]);
    expect(late).toMatchObject({ status: 'fallback', summaryRequests: 1 });
  }));
