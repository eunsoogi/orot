import '../../aiFeatures/integration/testSupport/remoteConversationKeychain';
import '../../voiceConversation/testSupport/allowedLiveReads';
import { closedAnswerData } from '../../aiFeatures/integration/testSupport/closedAnswerRoutes';
import { openLiveReadCall } from '../../voiceConversation/testSupport/liveReadCallFixture';
import { prepareAndPersistVisitTurn } from '../testSupport/visitBackgroundEvidenceRun';

jest.setTimeout(60_000);

beforeEach(() => {
  jest
    .spyOn(Date, 'now')
    .mockReturnValue(Date.parse('2026-10-07T04:00:00.000Z'));
});
afterEach(() => {
  jest.restoreAllMocks();
});

test.each([
  [25, 0],
  [50, 0],
  [100, 3_000],
] as const)(
  'voice generated-artifact reader accepts persisted v2 Visit Questions turn with %i prior AI results',
  async (count, paddingLength) => {
    const run = await prepareAndPersistVisitTurn({
      count,
      questionCount: 3,
      paddingLength,
    });
    const live = await openLiveReadCall({
      callId: `voice-visit-bg-${count}`,
      openData: async () => ({
        ...closedAnswerData({
          db: run.database,
          storage: run.reopenedStorage,
        }),
        borrowLiveHealthProof: () => ({
          current: () => true,
          beforeDispatch: () => () => {},
          dispose() {},
        }),
      }),
    });
    try {
      if (paddingLength > 0) expect(run.raw.length).toBeGreaterThan(256 * 1024);
      const reply = await live.read('req-1', 'local-conversation-artifacts', {
        query: '진료 질문을 준비해 주세요',
      });
      const text = typeof reply === 'string' ? reply : JSON.stringify(reply);
      expect(text).toContain('진료 질문을 준비했어요.');
      expect(text).toContain('sourceStatus');
      expect(text).toContain('current');
      expect(text).not.toContain('stale');
    } finally {
      live.close();
      run.close();
    }
  },
);
