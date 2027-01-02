import '../testSupport/remoteConversationKeychain';
import type { ConversationContextTurn } from '@orot/agent-runtime';
import { withPromptCheckpointFile } from '../../../storage/testSupport/promptCheckpointSessions';
import {
  nativeLikeTokenCounter,
  nativeLikeTokens,
} from '../../../providers/apple/testSupport/nativeLikeTokenCounter';
import { fitsRemoteConversationHistory } from '../remoteConversationBudget';
import {
  conversation,
  longSession,
  onDeviceModel,
  question,
  range,
  summaryInputs,
  summaryText,
  WINDOW,
} from '../testSupport/onDeviceConversationFixture';

/**
 * On-device history and compaction are sized with the model's own token
 * count where the route has one. A stub counter with the host-measured
 * per-character rates stands in for the tokenizer; no device or model runs.
 * The history budget stays half the selected window (2,048 of 4,096 in
 * the original short-table case).
 */
const budget = WINDOW / 2;
const hangul = (count: number) => '가'.repeat(count);
const table = (rows: number) => '2026|0412|0071|9384\n'.repeat(rows);

function turns(count: number, answer: (n: number) => string) {
  return Array.from({ length: count }, (_, i) => ({
    id: `turn-${i + 1}`,
    createdAt: '2026-12-01T00:00:00.000Z',
    question: question(i + 1),
    answer: answer(i + 1),
    digest: `digest-${i + 1}`,
  })) satisfies ConversationContextTurn[];
}

const nativeHistory = (history: readonly ConversationContextTurn[]) =>
  history.reduce(
    (total, { question: q, answer }) =>
      total + nativeLikeTokens(JSON.stringify({ question: q, answer })),
    0,
  );

test('whole Korean history the estimate refuses is sent natively without a summary call', async () => {
  const answer = () => hangul(200);
  // The estimate refuses even the latest four; the native count admits all.
  expect(
    fitsRemoteConversationHistory({ turns: turns(4, answer) }, budget),
  ).toBe(false);
  expect(nativeHistory(turns(8, answer))).toBeLessThanOrEqual(budget);
  await withPromptCheckpointFile(async path => {
    const first = await longSession(path, 8, answer);
    try {
      const counter = nativeLikeTokenCounter();
      const model = onDeviceModel(undefined, undefined, counter);
      const live = conversation(model, first);
      expect(await live.send()).toMatchObject({ status: 'answer' });
      expect(counter.countPieces).toHaveBeenCalled();
      expect(model.generate).not.toHaveBeenCalled();
      expect(live.seen[0]).toMatchObject({
        turns: range(1, 8),
        omitted: false,
      });
      expect(live.seen[0]!.summary).toBeUndefined();
    } finally {
      first.fixture.close();
    }
  });
});

test('numeric history the estimate admits is compacted natively instead of sent whole', async () => {
  // Long digit runs keep the shared estimate below the actual native-like
  // full-request count; the old short table no longer has that property.
  const numericWindow = 6500;
  const numericBudget = numericWindow / 2;
  const answerRoom = numericWindow - 1280;
  const answer = () => '2026041200719384'.repeat(20);
  expect(
    fitsRemoteConversationHistory({ turns: turns(12, answer) }, numericBudget),
  ).toBe(true);
  expect(nativeHistory(turns(12, answer))).toBeGreaterThan(numericBudget);
  await withPromptCheckpointFile(async path => {
    const first = await longSession(path, 12, answer);
    try {
      // Without a native-like counter the measured whole request really fits.
      const estimated = onDeviceModel(numericWindow);
      const before = conversation(estimated, first);
      await before.send();
      expect(before.seen[0]).toMatchObject({
        turns: range(1, 12),
        omitted: false,
      });

      expect(estimated.generate).not.toHaveBeenCalled();
      expect(
        await estimated.measure(estimated.answers[0]!),
      ).toBeLessThanOrEqual(answerRoom);
      const counter = nativeLikeTokenCounter();
      const model = onDeviceModel(numericWindow, undefined, counter);
      expect(await model.measure(estimated.answers[0]!)).toBeGreaterThan(
        answerRoom,
      );
      const live = conversation(model, first);
      await live.send();
      const seen = live.seen[0]!;
      expect(seen.turns).not.toEqual(range(1, 12));
      expect(seen.turns.slice(-4)).toEqual(range(9, 12));
      // Either a summary now carries the older turns or they are reported.
      expect(seen.summary !== undefined || seen.omitted === true).toBe(true);
      expect(
        nativeHistory(turns(12, answer).slice(12 - seen.turns.length)),
      ).toBeLessThanOrEqual(numericBudget);
      expect(await model.measure(model.answers[0]!)).toBeLessThanOrEqual(
        answerRoom,
      );
    } finally {
      first.fixture.close();
    }
  });
});

// The original short table is still covered at its original 4,096-token
// window. The scoped prompt now has room to retain a real summary instead of
// falling back to dispatching the unchanged oversized request.
test('scoped numeric history retains the older summary and latest four inside the measured room', async () => {
  const answer = () => table(9);
  expect(
    fitsRemoteConversationHistory({ turns: turns(12, answer) }, budget),
  ).toBe(true);
  expect(nativeHistory(turns(12, answer))).toBeGreaterThan(budget);
  await withPromptCheckpointFile(async path => {
    const first = await longSession(path, 12, answer);
    try {
      const model = onDeviceModel();
      const live = conversation(model, first);
      expect(await live.send()).toMatchObject({ status: 'answer' });
      expect(await model.measure(model.measuredRequests[0]!)).toBeGreaterThan(
        WINDOW - 1280,
      );
      expect(model.generate).toHaveBeenCalledTimes(1);
      expect(
        summaryInputs(model).flatMap(input =>
          input.turns.map(turn => ({
            question: turn.question,
            answer: turn.answer,
          })),
        ),
      ).toEqual(
        turns(8, answer).map(turn => ({
          question: turn.question,
          answer: turn.answer,
        })),
      );
      expect(live.seen).toEqual([
        { turns: range(9, 12), summary: summaryText, omitted: false },
      ]);
      expect(await model.measure(model.answers[0]!)).toBeLessThanOrEqual(
        WINDOW - 1280,
      );
    } finally {
      first.fixture.close();
    }
  });
});
