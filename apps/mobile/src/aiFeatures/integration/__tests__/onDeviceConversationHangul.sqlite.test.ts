import '../testSupport/remoteConversationKeychain';
import {
  conversationSummaryFits,
  type ConversationContextTurn,
} from '@orot/agent-runtime';
import {
  checkpointCount,
  withPromptCheckpointFile,
} from '../../../storage/testSupport/promptCheckpointSessions';
import { conversationHistorySizes } from '../remoteConversationBudget';
import {
  askedSummaryCharacters,
  conversation,
  longSession,
  onDeviceModel,
  range,
} from '../testSupport/onDeviceConversationFixture';

/**
 * Hangul costs three estimated tokens per character under the shared
 * estimator, so a 4,096 on-device window carries little history. These tests
 * use Hangul-cost synthetic turns and a stub Apple model: no call is spent on
 * a summary that cannot travel with the latest four turns, and a summary of
 * the length the request asks for always fits.
 */
const hangul = (count: number) => '가'.repeat(count);

function shortTurn(n: number, answer = 'Synthetic short answer.') {
  return {
    id: `turn-${n}`,
    createdAt: `2026-12-01T00:${String(n).padStart(2, '0')}:00.000Z`,
    question: `Synthetic question turn-${n}`,
    answer,
    digest: `digest-${n}`,
  } satisfies ConversationContextTurn;
}

afterEach(() => jest.restoreAllMocks());

test('when the latest four Hangul turns exceed the history budget, no summary call is made on any send', async () => {
  await withPromptCheckpointFile(async path => {
    const first = await longSession(path, 8, () => hangul(200));
    try {
      const model = onDeviceModel();
      const live = conversation(model, first);
      for (let send = 0; send < 3; send++)
        expect(await live.send()).toMatchObject({ status: 'answer' });
      expect(model.generate).not.toHaveBeenCalled();
      for (const seen of live.seen) {
        expect(seen.summary).toBeUndefined();
        expect(seen.omitted).toBe(true);
        expect(seen.turns.slice(-4)).toEqual(range(5, 8));
      }
      expect(await checkpointCount(first.fixture.database)).toBe(0);
    } finally {
      first.fixture.close();
    }
  });
});

test('a Hangul session reaches compacted when every summary is as long as the request asked', async () => {
  await withPromptCheckpointFile(async path => {
    const first = await longSession(path, 20, () => hangul(60));
    try {
      const model = onDeviceModel(undefined, request =>
        hangul(askedSummaryCharacters(request)),
      );
      const live = conversation(model, first);
      for (let send = 0; send < 8; send++) {
        await live.send();
        if (live.seen.at(-1)!.summary !== undefined) break;
      }
      // One summary call per request at most, each asking for a length.
      expect(model.generate).toHaveBeenCalledTimes(live.seen.length);
      for (const request of model.requests)
        expect(askedSummaryCharacters(request)).toBeGreaterThan(0);
      const done = live.seen.at(-1)!;
      expect(done.summary).toBe(
        hangul(askedSummaryCharacters(model.requests.at(-1)!)),
      );
      expect(done.omitted).toBe(false);
      expect(done.turns).toEqual(range(17, 20));
    } finally {
      first.fixture.close();
    }
  });
});

test('an old Hangul turn too large for one summary request is never sent and is not cut', async () => {
  await withPromptCheckpointFile(async path => {
    const first = await longSession(path, 8, n =>
      n === 1 ? hangul(1500) : hangul(30),
    );
    try {
      const model = onDeviceModel();
      const live = conversation(model, first);
      for (let send = 0; send < 3; send++) await live.send();
      expect(model.generate).not.toHaveBeenCalled();
      for (const seen of live.seen) {
        expect(seen.summary).toBeUndefined();
        expect(seen.omitted).toBe(true);
        expect(seen.turns).toEqual(range(2, 8));
      }
    } finally {
      first.fixture.close();
    }
  });
});

test('a single old turn above about 750 Hangul characters does not fit one 4,096 summary request', () => {
  const { bound, summaryRoom } = conversationHistorySizes({
    contextWindowTokens: 4096,
  }).bounded!;
  const room = summaryRoom([1, 2, 3, 4].map(n => shortTurn(n))).summaryTokens;
  const fits = (chars: number) =>
    conversationSummaryFits(
      { turns: [shortTurn(9, hangul(chars))], summaryTokens: room },
      bound,
    );
  expect(fits(700)).toBe(true);
  expect(fits(800)).toBe(false);
});

test.each([
  [4096, 2048, 1024],
  [8192, 4096, 2048],
  [32768, 16384, 2048],
])(
  'a %i window: history %i, summary response %i, and a short summary request fits',
  (window, budget, response) => {
    const local = conversationHistorySizes({
      contextWindowTokens: window,
    }).bounded!;
    expect(local.budget).toBe(budget);
    expect(local.bound).toEqual({
      contextWindowTokens: window,
      maxOutputTokens: response,
    });
    const room = local.summaryRoom(
      [1, 2, 3, 4].map(n => shortTurn(n)),
    ).summaryTokens;
    // Half the history budget, and never more than the response limit.
    expect(room).toBe(Math.min(Math.floor(budget / 2), response));
    expect(
      conversationSummaryFits(
        { turns: [shortTurn(9)], summaryTokens: room },
        local.bound,
      ),
    ).toBe(true);
  },
);
