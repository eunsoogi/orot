import '../testSupport/remoteConversationKeychain';
import '../../../voiceConversation/testSupport/allowedLiveReads';
import {
  answersBefore,
  shownAnswers,
  storedRows,
  turnText,
  type ClosingReason,
} from '../../../storage/testSupport/closedAnswers';
import {
  answerAfterCall,
  callLines,
  callThatReads,
  exchanges,
  lineText,
  linesIn,
} from '../testSupport/callOverAnswers';
import {
  conversationAnswer,
  conversationServices,
  selectSyntheticModel,
  selectableModels,
  type SelectableModel,
} from '../testSupport/closedAnswerRoutes';

const lookup = 'local-conversation-artifacts';
const personLines = callLines.filter(line => line.startsWith('CALL-ASKED'));
/** The next typed question, the first one after a restart, and a question in
 * another conversation that looks the call up. */
const ways = ['typed', 'restart', 'another'] as const;
type Way = (typeof ways)[number];

async function conversation(
  model: SelectableModel,
  reason: ClosingReason,
  exchange: number,
  recorded = true,
) {
  const f = await answersBefore(reason);
  const call = await callThatReads(f, exchange);
  await call.hangUp(recorded ? undefined : null);
  await answerAfterCall(f, call.marker);
  let looked = false;
  const { bodies, restore } = await selectSyntheticModel(model, body => {
    if (looked || !body.includes(lookup)) return conversationAnswer;
    looked = true;
    return { id: 'call_1', name: lookup, arguments: { query: 'CALL' } };
  });
  const { sendRagMessage } = conversationServices(f);
  return {
    ...f,
    call,
    async ask(way: Way) {
      looked = way !== 'another';
      const from = bodies.length;
      const typed = [...(await shownAnswers(f)), 'aftercall'];
      await sendRagMessage('고마워요.', [], new AbortController().signal, {
        inputOrigin: 'composer',
        suppressContextualOpening: true,
        retentionSession: {
          id: way === 'another' ? 'elsewhere' : 'selected',
          version: 0,
        },
        ...(way === 'typed'
          ? {
              retainedHistory: typed.map(id => ({
                id,
                question: turnText(id).question,
              })),
              retainedVoiceCallIds: [call.marker],
            }
          : {}),
      });
      const sent = bodies.slice(from).join('\n');
      expect(sent).not.toBe('');
      return {
        lines: linesIn(sent),
        after: sent.includes('ANSWER-AFTERCALL-TEXT'),
        omitted: /priorDialogueOmitted\\*":true/u.test(sent),
      };
    },
    /** What the person can see of the call and of the answers. */
    shown: async () =>
      JSON.stringify([
        await shownAnswers(f),
        await f.storage.readTaskCards('selected', 0),
        await f.storage.readObservedVoiceCaptions('selected', 0, call.marker),
      ]),
    end() {
      restore();
      jest.restoreAllMocks();
      f.close();
    },
  };
}

const cases = [
  ...exchanges.map(n => ['cited record edited', n] as const),
  ['cited record deleted', 2] as const,
  ['record of the cited period edited', 2] as const,
];

describe.each(selectableModels)('%s', model => {
  test.each(cases)(
    'a call that received an answer: %s, exchange %i',
    async (reason, exchange) => {
      const f = await conversation(model, reason, exchange);
      try {
        for (const way of ['typed', 'restart'] as const)
          expect(await f.ask(way)).toEqual({
            // Private Cloud Compute gets the latest four turns, call included.
            lines: callLines,
            after: true,
            omitted: expect.any(Boolean),
          });
        // Another conversation finds the later answer, never the call itself.
        expect(await f.ask('another')).toMatchObject({
          lines: [],
          after: true,
        });
        const shown = await f.shown();
        await f.closeNow();
        const rows = await storedRows(f.db);
        // The person's question of that exchange came before the answer.
        const open = callLines.slice(0, 2 * exchange - 1);
        for (const way of ['typed', 'restart'] as const)
          expect(await f.ask(way)).toEqual({
            lines: open,
            after: false,
            omitted: true,
          });
        expect(await f.ask('another')).toMatchObject({
          lines: [],
          after: false,
        });
        expect(await storedRows(f.db)).toBe(rows);
        expect(await f.shown()).toBe(shown);
      } finally {
        f.end();
      }
    },
  );

  test.each(['cited record edited', 'cited record deleted'] as const)(
    'no request holds the words that were read out: %s',
    async reason => {
      const f = await conversation(model, reason, 2);
      try {
        await f.closeNow();
        for (const way of ways)
          expect((await f.ask(way)).lines).not.toContain(
            lineText('assistant', 2),
          );
      } finally {
        f.end();
      }
    },
  );

  test('a call without a recorded origin', async () => {
    const f = await conversation(model, 'cited record edited', 2, false);
    try {
      const shown = await f.shown();
      const expected = { lines: personLines, after: true, omitted: true };
      for (const way of ['typed', 'restart'] as const)
        expect(await f.ask(way)).toEqual(expected);
      await f.closeNow();
      const rows = await storedRows(f.db);
      for (const way of ['typed', 'restart'] as const)
        expect(await f.ask(way)).toEqual(expected);
      expect(await storedRows(f.db)).toBe(rows);
      expect(await f.shown()).toBe(shown);
    } finally {
      f.end();
    }
  });
});
