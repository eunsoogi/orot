import {
  estimatedMessagesTokens,
  estimatedTextTokens,
} from '@orot/agent-runtime';
import { InMemoryFakeLanguageModelProvider } from '@orot/model-runtime';
import type { ArtifactMetadata } from '../../../healthEvidence/artifactDiscovery';
import {
  carriedSummaryFits,
  carriedSummaryRequest,
} from '../../../carriedSummary/summaryRequest';
import { carriedSummarySizes } from '../../../carriedSummary/summarySize';
import {
  compactConversationArtifactExcerpt,
  conversationArtifactExcerpt,
} from '../conversationArtifactExcerpt';
import { jsonByteLength } from '../evidenceUtils';
import { readableMaterialText } from '../materialValues';

jest.mock('../../../i18n/civilTime', () => ({
  ...jest.requireActual('../../../i18n/civilTime'),
  deviceTimeZone: () => 'Asia/Seoul',
}));
const at = '2026-12-22T21:19:00.000Z';
const end = '2026-12-22T22:19:00.000Z';
const shownAt = '2026년 12월 23일 06:19';
const shownEnd = '2026년 12월 23일 07:19';
const question = '합성 질문';
const answer = '합성 답변. 원문 시각 ' + at;
const metadata: ArtifactMetadata = {
  id: 'synthetic-answer',
  type: 'conversation_turn',
  originFeature: 'conversation',
  originSession: 'synthetic-session',
  createdAt: at,
  eventTime: null,
  revision: 'synthetic-revision',
  providerId: 'fake',
  modelId: 'fake',
  completion: 'complete',
  review: 'unreviewed',
};
test('a prior answer uses local time, without changing authored text or the saved source', () => {
  const full = conversationArtifactExcerpt(
    metadata,
    { question, answer },
    [],
    'current',
    true,
  );
  const compact = compactConversationArtifactExcerpt(metadata, 'current');
  expect(JSON.parse(full)).toMatchObject({ at: shownAt, question, answer });
  expect(JSON.parse(full)).not.toHaveProperty('createdAt');
  expect(JSON.parse(compact)).toMatchObject({ at: shownAt });
  expect(JSON.parse(compact)).not.toHaveProperty('createdAt');
  expect(metadata.createdAt).toBe(at);
  // The actual pre-change provider serializers for this same fixture cost
  // 253 and 128 tokens; no authored content or evidence was shortened.
  expect(estimatedTextTokens(full)).toBeLessThanOrEqual(253);
  expect(estimatedTextTokens(compact)).toBeLessThanOrEqual(128);
});
const provider = new InMemoryFakeLanguageModelProvider({
  capabilities: { requestControls: ['maxOutputTokens'] },
});
const material = {
  reports: [
    {
      kind: 'health_pattern',
      madeAt: at,
      period: { from: at, to: end },
      visit: { title: '합성 방문', at },
      request: question,
      claims: [answer],
    },
  ],
  turns: [{ at, question, answer }],
};
test.each([
  [4096, 3778],
  [8192, 11970],
])(
  'the same formerly full carried request still fits the %i window',
  async (window, historyLength) => {
    const sizes = carriedSummarySizes({ contextWindowTokens: window });
    const edge = {
      ...material,
      turns: [
        ...material.turns,
        { at, question: 'a'.repeat(historyLength), answer: '합성' },
      ],
    };
    const request = carriedSummaryRequest(edge, sizes, provider);
    const message = request.messages[1]!;
    if (message.role !== 'user') throw new Error('Expected carried input.');
    expect(JSON.parse(String(message.content))).toEqual({
      reports: [
        {
          kind: ['health_pattern', shownAt],
          period: shownAt + ' ~ ' + shownEnd,
          visit: [shownAt, '합성 방문'],
          request: question,
          claims: [answer],
        },
      ],
      turns: [
        { q: [shownAt, question], answer },
        { q: [shownAt, 'a'.repeat(historyLength)], answer: '합성' },
      ],
    });
    // The exact report plus history above previously used all 2,816/6,912
    // input tokens. Keep the original limit and every claim/turn.
    expect(sizes.inputTokens).toBe(window - 1024 - 256);
    expect(estimatedMessagesTokens(request.messages)).toBeLessThanOrEqual(
      sizes.inputTokens,
    );
    expect(await carriedSummaryFits(edge, sizes, provider)).toBe(true);
    expect(edge.reports[0]!.madeAt).toBe(at);
    expect(edge.turns[0]!.at).toBe(at);
  },
);

const rawWindow = (from: string, through: string, mean: number) => ({
  from,
  through,
  recordedDays: 5,
  totalDays: 7,
  mean,
});

test('bounded chart values retain their meaning without growing the provider estimate', () => {
  const cases: readonly [
    string,
    Record<string, unknown>,
    Record<string, unknown>,
  ][] = [
    [
      'overview_step_fact',
      {
        metric: 'steps',
        statistic: 'selected_sensor_recorded_daily_sum',
        date: '2026-12-23',
        count: 5430,
        partial: false,
      },
      { steps: '5430 걸음', partial: false },
    ],
    [
      'overview_heart_rate',
      {
        metric: 'heart_rate',
        statistic: 'selected_sensor_daily_mean',
        date: '2026-12-23',
        value: 74,
        unit: 'count/min',
      },
      { metric: 'heart_rate', value: '74 회/분' },
    ],
    [
      'overview_workout_heart_rate',
      {
        category: 'workout_heart_rate',
        fromInclusive: at,
        toExclusive: end,
        meanBpm: 74,
      },
      { periodToExclusive: shownAt + ' ~ ' + shownEnd, mean: '74 회/분' },
    ],
    [
      'overview_workout_duration',
      {
        metric: 'workout_duration',
        statistic: 'all_sources_daily_sum',
        date: '2026-12-23',
        unit: 'min',
        value: 95,
      },
      { value: '1시간 35분' },
    ],
    [
      'overview_sleep_episode',
      {
        metric: 'sleep',
        statistic: 'overview_latest_observed_episode',
        displayedDate: '2026-12-23',
        asleepMinutes: 435,
        stagesShown: true,
      },
      { asleep: '7시간 15분', stagesShown: true },
    ],
    [
      'overview_body_mass',
      {
        metric: 'body_mass',
        statistic: 'selected_sensor_latest_daily_measurement',
        date: '2026-12-23',
        unit: 'kg',
        value: 68.2,
      },
      { value: '68.2 kg' },
    ],
  ];
  for (const [kind, raw, expected] of cases) {
    const typed = kind + ': ' + JSON.stringify(raw);
    const readable = readableMaterialText(typed);
    expect(JSON.parse(readable.slice(kind.length + 2))).toMatchObject(expected);
    expect(readableMaterialText(readable)).toBe(readable);
    expect(estimatedTextTokens(readable)).toBeLessThanOrEqual(
      estimatedTextTokens(typed),
    );
    expect(jsonByteLength(readable)).toBeLessThanOrEqual(1024);
  }
  for (const [kind, metric] of [
    ['overview_sleep_comparison', 'sleep'],
    ['overview_workout_duration_comparison', 'workout_duration'],
  ] as const) {
    const typed =
      kind +
      ': ' +
      JSON.stringify({
        metric,
        statistic: 'selected_sensor_recorded_day_mean',
        unit: 'min',
        previous: rawWindow('2026-12-09', '2026-12-15', 65),
        recent: rawWindow('2026-12-16', '2026-12-22', 126),
        magnitude: 61,
        direction: 'up',
      });
    const readable = readableMaterialText(typed);
    expect(JSON.parse(readable.slice(kind.length + 2))).toEqual({
      statistic: 'selected_sensor_recorded_day_mean',
      direction: 'up',
      inclusiveDaysEach: 7,
      previous: {
        days: '2026-12-09 ~ 2026-12-15',
        recordedDays: 5,
        mean: '1시간 5분',
      },
      recent: {
        days: '2026-12-16 ~ 2026-12-22',
        recordedDays: 5,
        mean: '2시간 6분',
      },
      magnitude: '1시간 1분',
    });
    expect(estimatedTextTokens(readable)).toBeLessThanOrEqual(
      estimatedTextTokens(typed),
    );
    expect(jsonByteLength(readable)).toBeLessThanOrEqual(1024);
  }
});
