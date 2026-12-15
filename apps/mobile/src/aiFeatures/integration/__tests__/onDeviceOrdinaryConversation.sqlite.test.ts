import '../testSupport/remoteConversationKeychain';
import { withPromptCheckpointFile } from '../../../storage/testSupport/promptCheckpointSessions';
import {
  longSession,
  question,
} from '../testSupport/onDeviceConversationFixture';
import { ordinaryConversation } from '../testSupport/onDeviceOrdinaryConversationFixture';

/**
 * An ordinary composer send on the on-device model goes through the compact
 * ordinary task and the real answer serializer. History that the route's
 * budget already admitted reaches the model whole: every question and answer
 * of the admitted turns, and the omission flag only when the user also sees
 * the omission notice. Synthetic turns and a stub Apple model only.
 */
const marker = (n: number) => `qa-answer-${n}!`;
const covered = 'Synthetic covered summary.';

function ordinarySends(target: Awaited<ReturnType<typeof longSession>>) {
  const live = ordinaryConversation(target);
  return {
    authorize: live.authorize,
    async send() {
      const { outcome, wire, notice } = await live.send();
      const numbers = Array.from({ length: 20 }, (_, i) => i + 1);
      return {
        outcome,
        answers: numbers.filter(n => wire.includes(marker(n))),
        questions: numbers.filter(n => wire.includes(`${question(n)}\\"`)),
        summary: wire.includes(covered),
        flag: wire.includes('priorDialogueOmitted\\":true'),
        notice,
      };
    },
  };
}

const span = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);

test.each([
  ['four long Hangul turns inside the budget', 4, 143],
  ['eight Hangul turns inside the budget', 8, 61],
])(
  '%s reach the model whole, with no omission flag or notice',
  async (_name, count, chars) => {
    await withPromptCheckpointFile(async path => {
      const first = await longSession(
        path,
        count,
        n => marker(n) + '한'.repeat(chars),
      );
      try {
        const live = ordinarySends(first);
        const sent = await live.send();
        expect(sent.outcome.status).toBe('answer');
        expect(live.authorize).not.toHaveBeenCalled();
        expect(sent.answers).toEqual(span(1, count));
        expect(sent.questions).toEqual(span(1, count));
        expect(sent.flag).toBe(false);
        expect(sent.notice).toBe(false);
      } finally {
        first.fixture.close();
      }
    });
  },
);

test('after compaction the summary and all of the latest four answers reach the model', async () => {
  await withPromptCheckpointFile(async path => {
    const first = await longSession(path, 20, n => marker(n) + '한'.repeat(96));
    try {
      const live = ordinarySends(first);
      let sent = await live.send();
      // While catching up, the flag and the user notice agree on every send.
      for (let n = 0; n < 8 && !sent.summary; n++) {
        expect(sent.notice).toBe(sent.flag);
        sent = await live.send();
      }
      expect(sent.summary).toBe(true);
      expect(sent.answers).toEqual(span(17, 20));
      expect(sent.questions).toEqual(span(17, 20));
      expect(sent.flag).toBe(false);
      expect(sent.notice).toBe(false);
    } finally {
      first.fixture.close();
    }
  });
});
