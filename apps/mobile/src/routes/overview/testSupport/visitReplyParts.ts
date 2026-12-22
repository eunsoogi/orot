import { appDataReads } from '../../../conversationTools/appDataReads';
import { conversationToolIds } from '../../../conversationTools/conversationToolDeclarations';
import type { SyntheticVisitReply } from './syntheticVisitReplies';

/** What a synthetic model answers or calls in a visit question request. */
const answer = (value: object, evidenceIds: readonly string[] = []) => ({
  text: JSON.stringify({ type: 'result', value, citations: evidenceIds }),
});
export const questions = (evidenceId = 'evidence-1', rationale?: string) =>
  answer(
    {
      status: 'suggestions',
      questions: [
        {
          kind: 'confirmed_fact',
          questionText:
            '수면 중 깨어나는 변화는 다음 진료에서 어떻게 설명할까요?',
          rationale: rationale ?? '최근 수면 기록을 의료진과 확인할 수 있어요.',
          priority: 'routine',
          evidenceIds: [evidenceId],
        },
      ],
    },
    [evidenceId],
  );
export const clarify = (message: string) =>
  answer({ status: 'needs_clarification', message });
export const goal = clarify('진료에서 무엇을 가장 확인하고 싶으세요?');
export const health = (args: object = {}) => ({
  name: appDataReads.health,
  args: { topics: ['sleep'], detail: 'summary', ...args },
});
export const search = { name: appDataReads.personal, args: { query: '수면' } };
export const read: SyntheticVisitReply = { calls: [health()] };
// Listed for every feature. A visit request has no Daily Summary to bookmark.
export const refused = {
  name: conversationToolIds.dailyReport,
  args: { target: 'preceding_daily_report' },
};
export const window = {
  fromInclusive: '2026-09-31T00:00:00Z',
  toExclusive: '2026-10-05T00:00:00Z',
  timeZone: 'UTC',
};
export const impossibleDate = { calls: [health({ window })] };
export const correctedDate = {
  calls: [
    health({ window: { ...window, fromInclusive: '2026-10-01T00:00:00Z' } }),
  ],
};
