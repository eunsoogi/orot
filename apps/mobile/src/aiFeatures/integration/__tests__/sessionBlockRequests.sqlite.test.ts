import '../testSupport/remoteConversationKeychain';
import type { SqlDatabase } from '@orot/storage';
import * as diagnostics from '../../../providers/diagnostics';
import { withPromptCheckpointFile } from '../../../storage/testSupport/promptCheckpointSessions';
import {
  conversationAnswer,
  selectableModels,
} from '../testSupport/closedAnswerRoutes';
import {
  blocksIn,
  earlierIn,
  restartedConversation,
  startOf,
} from '../testSupport/restartedConversation';

const lookup = 'local-conversation-artifacts';
const summary = '합성 요약 문장입니다.';
afterEach(() => jest.restoreAllMocks());

const savedTurns = async (db: SqlDatabase) =>
  (await db.execute('SELECT * FROM conversation_artifacts ORDER BY id')).rows;

/** The model asks the lookup tool once in every question that offers it. */
const looksUp = () => {
  let asked = '';
  return (body: string) => {
    const question = /찾기\d/u.exec(body.slice(body.lastIndexOf('찾기')))?.[0];
    if (!question || question === asked || !body.includes(lookup))
      return conversationAnswer;
    asked = question;
    return { id: 'call_1', name: lookup, arguments: { query: '이전답변3끝' } };
  };
};

test.each(selectableModels)(
  '%s: every request of a session starts with the same bytes, and a lookup finds an earlier turn',
  model =>
    withPromptCheckpointFile(async path => {
      const app = await restartedConversation(path, model, 5, looksUp());
      try {
        await app.publish([summary], 'turn-1');
        await app.restart();
        const stored = await savedTurns(app.db);
        const first = await app.ask('찾기1');
        expect(first.sent.length).toBeGreaterThan(1);
        // The turn after the last report is not carried, but it can be read.
        expect(earlierIn(first.sent[0]!)).toEqual([]);
        expect(first.sent.at(-1)).toContain('이전답변3끝');
        expect(await savedTurns(app.db)).toEqual(stored);

        // The conversation goes on, and a report writes a new summary.
        await app.save();
        await app.publish(['나중에 쓴 요약입니다.'], 'turn-6');
        await app.enter();
        const second = await app.ask('찾기2');
        expect(earlierIn(second.sent[0]!)).toContain('이전답변6끝');
        const all = [...first.sent, ...second.sent];
        expect(new Set(all.map(startOf)).size).toBe(1);
        for (const body of all) {
          expect(blocksIn(body)).toHaveLength(1);
          expect(JSON.parse(blocksIn(body)[0]!)).toEqual({
            notice: expect.any(String),
            summary: [summary],
          });
        }
        // The next session starts with the newest summary.
        await app.restart();
        const { sent } = await app.ask();
        expect(JSON.parse(blocksIn(sent[0]!)[0]!).summary).toEqual([
          '나중에 쓴 요약입니다.',
        ]);
      } finally {
        app.close();
      }
    }),
  120_000,
);

test.each(selectableModels)(
  '%s: without a summary, or after its source is deleted or closed, the request goes without the block',
  model =>
    withPromptCheckpointFile(async path => {
      const logged = jest.spyOn(diagnostics, 'providerDiagnostic');
      const app = await restartedConversation(path, model, 3);
      try {
        await app.restart();
        const none = await app.ask();
        expect(none.outcome).toMatchObject({ status: 'answer' });
        expect(blocksIn(none.sent[0]!)).toEqual([]);

        // One source is deleted. The other one is still shown, but a model may
        // no longer read it.
        for (const [turn, mark] of [
          ['turn-2', 'conversation_deleted_artifacts'],
          ['turn-3', 'conversation_invalid_parents'],
        ] as const) {
          expect(await app.publish([summary], turn)).toBe(true);
          await app.save();
          await app.restart();
          expect(blocksIn((await app.ask()).sent[0]!)).toHaveLength(1);
          await app.db.execute(`INSERT INTO ${mark} (id) VALUES (?)`, [turn]);
          const { outcome, sent } = await app.ask();
          expect(outcome).toMatchObject({ status: 'answer' });
          expect(sent.join()).not.toContain(summary);
        }
        expect(JSON.stringify(logged.mock.calls)).not.toMatch(
          /합성 요약|이전답변|An AI wrote/u,
        );
      } finally {
        app.close();
      }
    }),
  120_000,
);

test.each(selectableModels)(
  '%s: turns that the screen still names stay in the session before, without a notice',
  model =>
    withPromptCheckpointFile(async path => {
      const app = await restartedConversation(path, model, 3);
      try {
        await app.restart();
        const retainedHistory = [1, 2, 3].map(n => ({
          id: `turn-${n}`,
          question: `이전질문${n}끝`,
        }));
        const { outcome, sent } = await app.ask('고마워요.', {
          retainedHistory,
        });
        expect(earlierIn(sent.join())).toEqual([]);
        expect(outcome).not.toHaveProperty('priorDialogueOmitted', true);
      } finally {
        app.close();
      }
    }),
  120_000,
);
