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
 * Hangul boundaries through the actual composer and answer serializer. Each
 * selected window is checked against the measured complete provider wire;
 * the fixed 255/256/257 room fixtures exercise the existing summary decision
 * at its actual boundary. No raw turn is cut to manufacture a fitting summary.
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
const ANSWER_RESERVE = 1280;

function hangulTurns(mode: Mode) {
  const size = mode === 'catch' || mode === 'partialOver' ? 12 : 6;
  const over = mode === 'over' || mode === 'partialOver';
  const room = { room255: 255, room256: 256, room257: 257 }[mode as string];
  const length = (n: number) =>
    n <= size - 4
      ? mode === 'huge' && n === 1
        ? 1800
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
  // Build neighboring tail lengths; their actual provider wire is measured below.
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
      let window =
        mode === 'max' || mode === 'catch'
          ? 5200
          : mode === 'huge'
            ? 4500
            : 4096;
      if (mode.startsWith('room')) {
        // Probe under an impossible floor, then use that exact measured wire
        // to leave the requested 255/256/257 tokens in the selected window.
        const probe = ordinaryConversation(first, { window });
        const observed = await probe.send();
        expect(observed.calls).toBe(0);
        const floor = await probe.model.measure(
          probe.model.measuredRequests[1]!,
        );
        expect(floor + ANSWER_RESERVE).toBeGreaterThan(window);
        window = floor + ANSWER_RESERVE + Number(mode.slice(4));
      }
      const live = ordinaryConversation(first, {
        window,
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
      if (mode.startsWith('room')) {
        const floor = await live.model.measure(live.model.measuredRequests[1]!);
        expect(window - ANSWER_RESERVE - floor).toBe(Number(mode.slice(4)));
      }
      const noCall = ['over', 'partialOver', 'huge', 'room255'];
      for (const sent of stats) {
        expect(sent.outcome.status).toBe('answer');
        expect(sent.calls).toBeLessThanOrEqual(turns.length - 4);
        // The latest four questions and answers always reach the model whole.
        expect(sent.paired).toBe(4);
        if (noCall.includes(mode)) {
          expect(sent.calls).toBe(0);
          expect(sent.notice).toBe(false);
          for (const { answer } of turns) expect(sent.wire).toContain(answer);
        }
        // The notice shows exactly while no summary represents older turns.
        // Without a declared window the same rule has room for every turn.
        if (mode === 'pcc') {
          expect(sent).toMatchObject({ calls: 0, notice: false });
          for (const { answer } of turns) expect(sent.wire).toContain(answer);
        } else if (!noCall.includes(mode)) expect(sent.notice).toBe(!sent.used);
      }
      if (['max', 'catch', 'room256', 'room257'].includes(mode)) {
        expect(stats.at(-1)!.used).toBe(true);
        // Every summary consumes the next previously unseen ordered turn,
        // even if a single user send needs more than one bounded chunk.
        const summarized = live.summaries.flatMap(request => {
          const data = request.messages[1]!;
          if (data.role !== 'user')
            throw new Error('Unexpected summary request');
          return JSON.parse(data.content as string).turns.map(
            (turn: { question: string }) => turn.question,
          ) as string[];
        });
        expect(summarized).toEqual(
          turns.slice(0, summarized.length).map(turn => turn.question),
        );
        expect(summarized.length).toBeGreaterThan(0);
        expect(summarized.length).toBeLessThanOrEqual(turns.length - 4);
      }
      // On-device sends never ask for remote consent; PCC is a remote route.
      if (mode !== 'pcc') expect(live.authorize).not.toHaveBeenCalled();
    } finally {
      first.fixture.close();
    }
  });
});
