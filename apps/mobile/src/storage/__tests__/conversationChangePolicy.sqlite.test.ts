import { withDatabasePath } from '../../../test-support/withMigratedDatabase';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { readConversationChanges } from '../conversationChangeLines';
import { createConversationMemorySwitch } from '../conversationMemorySwitch';
import {
  change,
  conversationChangeFixture,
  forget,
  save,
} from '../testSupport/conversationChangeFixture';

test.each([
  ['change', true],
  ['forget', true],
  ['change', false],
  ['forget', false],
] as const)(
  'an unresolved statement proposed as %s with the switch on: %s',
  async (action, enabled) => {
    const f = await conversationChangeFixture();
    try {
      const old = '당뇨가 있어요.';
      const said = '당뇨병은 다 나았어요.';
      await f.say(old, [save(old, old)]);
      if (!enabled) await createConversationMemorySwitch(f.database).revoke();
      const proposal =
        action === 'forget'
          ? forget(old)
          : change(old, '당뇨병이 다시 생겼어요.', said);
      const { requestId, lines } = await f.say(said, [proposal], {
        sessionId: 'another conversation',
      });
      expect(lines.map(line => [line.action, line.state, line.reason])).toEqual(
        enabled ? [['save', 'done', undefined]] : [],
      );
      expect(await f.memories()).toEqual(enabled ? [old, said] : [old]);
      expect(await f.sourceOf(said)).toEqual(enabled ? [requestId] : []);
    } finally {
      f.close();
    }
  },
);

test('a cancelled event stated in the past is a fact, not a deletion command', async () => {
  const f = await conversationChangeFixture();
  try {
    const past = '검진 예약이 취소됐어요.';
    const { lines, requestId } = await f.say(past, [forget('검진 예약')]);
    expect(lines).toMatchObject([{ action: 'save', state: 'done' }]);
    expect(await f.sourceOf(past)).toEqual([requestId]);
  } finally {
    f.close();
  }
});

test('eight changes leave one persistent notice without an item or action', () =>
  withDatabasePath(true, async filename => {
    const names = [
      '사과',
      '배추',
      '양배추',
      '바나나',
      '참외',
      '딸기',
      '망고',
      '포도',
      '자몽',
      '자두',
    ];
    const f = await conversationChangeFixture(filename);
    let first: string;
    let second: string;
    try {
      const notes = names.map(name => `저는 ${name}에 알레르기가 있어요.`);
      for (const said of notes) {
        await f.say(said, [save(said, said)]);
      }
      const request = '기억 전부 지워 줘.';
      const firstAnswer = await f.say(
        request,
        notes.map(note => forget(note)),
      );
      first = firstAnswer.requestId;
      expect(firstAnswer.lines).toHaveLength(9);
      expect(
        firstAnswer.lines.slice(0, 8).every(line => line.state === 'done'),
      ).toBe(true);
      expect(await f.memories()).toHaveLength(2);
      const secondAnswer = await f.say(
        request,
        notes.slice(8).map(note => forget(note)),
      );
      second = secondAnswer.requestId;
      expect(await f.memories()).toEqual([]);
    } finally {
      f.close();
    }
    const reopened = openSqliteTestDatabase(filename);
    try {
      const rows = await readConversationChanges(reopened.database, [
        first!,
        second!,
      ]);
      expect(rows.get(first!)?.slice(8)).toEqual([
        expect.objectContaining({ limitReached: true, undoable: false }),
      ]);
      expect(rows.get(first!)?.at(-1)?.opens).toBeUndefined();
      expect(rows.get(second!)).toHaveLength(2);
      expect(rows.get(second!)?.some(line => line.limitReached)).toBe(false);
    } finally {
      reopened.close();
    }
  }));
