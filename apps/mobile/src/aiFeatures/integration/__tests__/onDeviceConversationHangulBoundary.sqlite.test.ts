import '../testSupport/remoteConversationKeychain';
import { estimatedMessagesTokens } from '@orot/agent-runtime';
import { APPLE_PCC_PROVIDER_ID } from '@orot/provider-apple';
import { APPLE_PCC_MODEL_ID } from '../../../providers/selection/privateCloudCompute';
import { withPromptCheckpointFile } from '../../../storage/testSupport/promptCheckpointSessions';
import {
  askedSummaryCharacters,
  longSession,
} from '../testSupport/onDeviceConversationFixture';
import { ordinaryConversation } from '../testSupport/onDeviceOrdinaryConversationFixture';

/**
 * Hangul boundaries of on-device compaction on a 4,096 window (history budget
 * 2,048) through an ordinary composer send and the real answer serializer.
 * The room is what the latest four turns leave in the history budget under
 * the shared estimator; below 256 no summary call is made. The latest four
 * questions and answers always reach the model whole, and the user notice
 * appears exactly while older turns are not represented.
 */
type Mode =
  | 'over'
  | 'partialOver'
  | 'room255'
  | 'room256'
  | 'room257'
  | 'max'
  | 'huge'
  | 'catch'
  | 'pcc';
const BUDGET = 2048;

function hangulTurns(mode: Mode) {
  const size = mode === 'catch' || mode === 'partialOver' ? 12 : 6;
  const over = mode === 'over' || mode === 'partialOver';
  const room = { room255: 255, room256: 256, room257: 257 }[mode as string];
  const length = (n: number) =>
    n <= size - 4
      ? mode === 'huge' && n === 1
        ? 900
        : mode === 'catch' || mode === 'partialOver'
          ? 290
          : 240
      : over
        ? 200
        : room
          ? 130
          : 65;
  const turns = Array.from({ length: size }, (_, i) => {
    const mark = String.fromCharCode(44032 + i + 1);
    return {
      question: `질문${mark}`,
      answer: `답변${mark}${'한'.repeat(length(i + 1))}`,
    };
  });
  const tailCost = () =>
    turns.slice(-4).reduce(
      (sum, turn) =>
        sum +
        estimatedMessagesTokens([
          { role: 'user', content: turn.question },
          { role: 'assistant', content: turn.answer },
        ]),
      0,
    );
  // Pad the last answer so the latest four leave exactly `room` tokens.
  if (room) turns[size - 1]!.answer += '.'.repeat(BUDGET - room - tailCost());
  return { turns, room: BUDGET - tailCost() };
}

test.each<Mode>([
  'over',
  'partialOver',
  'room255',
  'room256',
  'room257',
  'max',
  'huge',
  'catch',
  'pcc',
])('Hangul boundary: %s', async mode => {
  await withPromptCheckpointFile(async path => {
    const { turns, room } = hangulTurns(mode);
    if (mode.startsWith('room')) expect(room).toBe(Number(mode.slice(4)));
    const first = await longSession(
      path,
      turns.length,
      n => turns[n - 1]!.answer,
      n => turns[n - 1]!.question,
    );
    try {
      const live = ordinaryConversation(first, {
        ...(mode === 'max'
          ? { summary: request => '한'.repeat(askedSummaryCharacters(request)) }
          : {}),
        ...(mode === 'pcc'
          ? {
              select: base => ({
                ...base,
                provider: { ...base.provider, id: APPLE_PCC_PROVIDER_ID },
                modelId: APPLE_PCC_MODEL_ID,
                privacyBoundary: 'selected-context-remote' as const,
                contextWindowTokens: undefined,
              }),
            }
          : {}),
      });
      const sends = mode === 'catch' ? 6 : mode.startsWith('room') ? 1 : 3;
      const latest = turns.slice(-4);
      const stats = [];
      for (let i = 0; i < sends; i++) {
        const sent = await live.send();
        const row = (
          await first.fixture.database.execute(
            'SELECT covered_count AS n, payload FROM conversation_prompt_checkpoints',
          )
        ).rows[0];
        stats.push({
          ...sent,
          used: !!row && sent.wire.includes(String(row.payload)),
          paired: latest.filter(
            turn =>
              sent.wire.includes(turn.question) &&
              sent.wire.includes(turn.answer),
          ).length,
        });
      }
      const noCall = ['over', 'partialOver', 'huge', 'room255'];
      for (const sent of stats) {
        expect(sent.outcome.status).toBe('answer');
        expect(sent.calls).toBeLessThanOrEqual(1);
        // The latest four questions and answers always reach the model whole.
        expect(sent.paired).toBe(4);
        if (noCall.includes(mode)) {
          expect(sent.calls).toBe(0);
          expect(sent.notice).toBe(true);
        }
        // The notice shows exactly while no summary represents older turns.
        // Without a declared window the same rule has room for every turn.
        if (mode === 'pcc') {
          expect(sent).toMatchObject({ calls: 0, notice: false });
          for (const { answer } of turns) expect(sent.wire).toContain(answer);
        } else expect(sent.notice).toBe(!sent.used);
      }
      if (['max', 'catch', 'room256', 'room257'].includes(mode))
        expect(stats.at(-1)!.used).toBe(true);
      // On-device sends never ask for remote consent; PCC is a remote route.
      if (mode !== 'pcc') expect(live.authorize).not.toHaveBeenCalled();
    } finally {
      first.fixture.close();
    }
  });
});
