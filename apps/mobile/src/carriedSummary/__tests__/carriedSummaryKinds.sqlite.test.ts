import '../../../test-support/mocks/conversationExecution';
import { formatDateTime } from '../../i18n';
import {
  later,
  memoryMarker,
  routeNames,
  routes,
  settle,
  withCarriedSummary,
} from '../testSupport/carriedSummaryHarness';
import type { CarriedSummaryHarness } from '../testSupport/carriedSummaryHarness';

const local = (value: string) => formatDateTime(new Date(value));
const visit = [expect.any(String), '가상 정기 진료'];
const kinds: readonly [
  string,
  (f: CarriedSummaryHarness) => Promise<unknown>,
  Record<string, unknown>,
][] = [
  [
    'Daily Summary',
    f => f.daily(),
    { kind: 'daily_summary', day: '2035-01-01' },
  ],
  [
    'Disease Possibility',
    f => f.possibility(),
    {
      kind: ['disease_possibility', local(later(10))],
      request: '질문 possibility',
      claims: ['첫 가능성 설명입니다.', '둘째 가능성 설명입니다.'],
    },
  ],
  [
    'Health Pattern Finder',
    f => f.pattern(),
    {
      kind: ['health_pattern', local(later(10))],
      period:
        local('2026-09-01T00:00:00Z') + ' ~ ' + local('2026-09-29T00:00:00Z'),
      claims: ['체중이 높은 날 혈압 평균이 더 높게 기록됐어요.'],
    },
  ],
  [
    'Visit Questions',
    f => f.visitQuestions(),
    {
      kind: ['visit_questions', local(later(10))],
      visit,
      claims: ['두통이 언제 심해지나요? 기록에 시간이 없어요.'],
    },
  ],
  [
    'recording recap',
    f => f.recap(),
    {
      kind: 'recording_recap',
      visit: expect.any(String),
    },
  ],
];

describe.each(routeNames)('%s', route => {
  test.each(kinds)(
    'a saved %s writes the summary from the one before it, the report and the turns since',
    (_name, make, entry) =>
      withCarriedSummary(routes[route], async f => {
        await f.earlierSummary();
        await f.turn('turn-new', later(2));
        await settle();
        expect(f.requests).toHaveLength(0);
        await make(f);
        await settle();
        expect(f.requests).toHaveLength(1);
        const input = f.input();
        expect(Object.keys(input).sort()).toEqual([
          'previousSummary',
          'reports',
          'turns',
        ]);
        expect(input.previousSummary).toEqual(['앞선 요약 문장입니다.']);
        expect(input.reports).toEqual([expect.objectContaining(entry)]);
        expect(input.reports[0].claims.length).toBeGreaterThan(0);
        expect(input.turns).toEqual([
          { q: [local(later(2)), '질문 turn-new'], answer: '대답 turn-new' },
        ]);
        // Neither the turn already summarized nor any stored record is read.
        const sent = JSON.stringify(f.requests);
        expect(sent).not.toContain('turn-old');
        expect(sent).not.toContain(memoryMarker);
        expect(await f.summary()).toEqual(['새 요약 문장입니다.']);
        expect(f.inFile('앞선 요약 문장입니다.')).toBe(false);
        // The permission of Conversation, asked only before leaving the device.
        const asked = f.authorize.mock.calls
          .map(([request]) => request)
          .filter(request => request.providerId === 'summary-model');
        expect(asked).toHaveLength(routes[route].remote ? 1 : 0);
        for (const request of asked)
          expect(request.consentScope?.purpose).toBe('record_conversation');
      }),
  );
});
