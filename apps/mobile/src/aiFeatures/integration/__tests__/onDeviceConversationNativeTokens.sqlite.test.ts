import '../testSupport/remoteConversationKeychain';
import type { ConversationContextTurn } from '@orot/agent-runtime';
import { withPromptCheckpointFile } from '../../../storage/testSupport/promptCheckpointSessions';
import {
  nativeLikeTokenCounter,
  nativeLikeTokens,
} from '../../../providers/apple/testSupport/nativeLikeTokenCounter';
import { APPLE_PROVIDER_CAPABILITIES } from '@orot/provider-apple';
import {
  conversationHistorySizes,
  fitsRemoteConversationHistory,
} from '../remoteConversationBudget';
import {
  conversation,
  longSession,
  onDeviceModel,
  question,
  range,
  summaryText,
  WINDOW,
} from '../testSupport/onDeviceConversationFixture';

/**
 * On-device history and compaction are sized with the model's own token
 * count where the route has one. A stub counter with the host-measured
 * per-character rates stands in for the tokenizer; no device or model runs.
 * The history budget stays half the window (2,048 of 4,096).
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
  const answer = () => table(9);
  expect(
    fitsRemoteConversationHistory({ turns: turns(12, answer) }, budget),
  ).toBe(true);
  expect(nativeHistory(turns(12, answer))).toBeGreaterThan(budget);
  await withPromptCheckpointFile(async path => {
    const first = await longSession(path, 12, answer);
    try {
      // Without a counter the estimate sends the whole session, as before.
      const estimated = onDeviceModel();
      const before = conversation(estimated, first);
      await before.send();
      expect(before.seen[0]).toMatchObject({
        turns: range(1, 12),
        omitted: false,
      });

      const counter = nativeLikeTokenCounter();
      const model = onDeviceModel(undefined, undefined, counter);
      const live = conversation(model, first);
      await live.send();
      const seen = live.seen[0]!;
      expect(seen.turns).not.toEqual(range(1, 12));
      expect(seen.turns.slice(-4)).toEqual(range(9, 12));
      // Either a summary now carries the older turns or they are reported.
      expect(seen.summary !== undefined || seen.omitted === true).toBe(true);
      expect(
        nativeHistory(turns(12, answer).slice(12 - seen.turns.length)),
      ).toBeLessThanOrEqual(budget);
    } finally {
      first.fixture.close();
    }
  });
});

test('six ordinary Korean turns are not counted again, which would drop the kept conversation', async () => {
  const answer = () => '오늘도 이야기를 나누어 주셔서 고마워요. '.repeat(4);
  const window = 8192;
  const { conversationTurnReserveTokens: reserve } =
    APPLE_PROVIDER_CAPABILITIES;
  const { budget: room } = conversationHistorySizes(
    { contextWindowTokens: window, nativeContextAdmission: true },
    0,
    reserve,
  );
  // The shared estimate alone would refuse them and ask for a count.
  expect(fitsRemoteConversationHistory({ turns: turns(6, answer) }, room)).toBe(
    false,
  );
  await withPromptCheckpointFile(async path => {
    const first = await longSession(path, 6, answer);
    try {
      const counter = nativeLikeTokenCounter();
      const model = onDeviceModel(window, undefined, counter);
      let continues = false;
      Object.assign(model.option.provider, {
        releaseConversation: jest.fn(),
        continuesConversation: () => continues,
      });
      const live = conversation(model, first);
      // The turn that opens the conversation counts what every turn repeats.
      await live.send();
      expect(counter.countPieces).toHaveBeenCalled();
      counter.countPieces.mockClear();
      continues = true;
      await live.send();
      expect(live.seen[1]).toMatchObject({ turns: range(1, 6) });
      expect(counter.countPieces).not.toHaveBeenCalled();
    } finally {
      first.fixture.close();
    }
  });
});

test('history is compacted before it takes the room one turn declared', async () => {
  // Fits half of the 8,192 window, but not beside what one turn needs.
  const answer = () => hangul(400);
  const window = 8192;
  const { conversationTurnReserveTokens: reserve } =
    APPLE_PROVIDER_CAPABILITIES;
  const { budget: room } = conversationHistorySizes(
    { contextWindowTokens: window, nativeContextAdmission: true },
    0,
    reserve,
  );
  expect(room).toBe(window - reserve!);
  expect(nativeHistory(turns(10, answer))).toBeLessThan(window / 2);
  expect(nativeHistory(turns(10, answer))).toBeGreaterThan(room);
  await withPromptCheckpointFile(async path => {
    const first = await longSession(path, 10, answer);
    try {
      const model = onDeviceModel(window, undefined, nativeLikeTokenCounter());
      const live = conversation(model, first);
      await live.send();
      const seen = live.seen[0]!;
      expect(model.generate).toHaveBeenCalledTimes(1);
      expect(seen).toMatchObject({ summary: summaryText, omitted: false });
      expect(
        nativeHistory(turns(10, answer).slice(10 - seen.turns.length)) +
          nativeLikeTokens(JSON.stringify(seen.summary)) +
          reserve!,
      ).toBeLessThanOrEqual(window);
    } finally {
      first.fixture.close();
    }
  });
});
