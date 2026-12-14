import { t } from '../../../i18n';
import { DailyReportOutputSchema } from '@orot/domain';
import {
  composeDailyReportFocus,
  dailyReportMainClaims,
} from '../dailyReportFocus';

const ref = (recordId: string) => ({ source: 'health_observation', recordId });
const metric = (concept: string, text: string, id: string) => ({
  text,
  concept,
  sourceReferences: [ref(id)],
});

test('a routine day judges the personal pattern and ties next steps to records', () => {
  const summary = composeDailyReportFocus({
    priority: [],
    candidates: [],
    comparisons: [],
    similar: () => [
      metric('체중', '합성 체중 비교', 'weight'),
      metric('심박수', '합성 심박수 비교', 'pulse'),
    ],
    gaps: () => [],
    routineObservations: () => [
      { text: '합성 수면 시간', sourceReferences: [ref('sleep')] },
    ],
  });
  // Keep confirmed comparisons and the cited sleep observation separate.
  expect(summary.map(item => item.focus)).toEqual([
    'takeaway',
    'observation',
    'follow_up',
  ]);
  expect(summary[0]?.text).toContain('체중, 심박수 기록은');
  expect(summary[0]?.text).toContain('평소 흐름과 비슷해 보여요');
  expect(summary[1]?.text).toBe('합성 수면 시간');
  expect(summary[0]?.text).not.toMatch(/정상|건강/);
  expect(summary[0]?.sourceReferences).toEqual([ref('weight'), ref('pulse')]);
  expect(summary[1]?.sourceReferences).toEqual([ref('sleep')]);
  expect(summary.at(-1)).toMatchObject({
    focus: 'follow_up',
    sourceReferences: [ref('weight')],
  });
  expect(summary.at(-1)?.text).toContain('체중 측정을 기록');
});

test('a sparse day presents the measured record without speculating about gaps', () => {
  const summary = composeDailyReportFocus({
    priority: [],
    candidates: [],
    comparisons: [],
    similar: () => [],
    gaps: () => [metric('혈당', '합성 혈당 값', 'glucose')],
  });
  expect(summary).toEqual([
    {
      focus: 'takeaway',
      text: '합성 혈당 값',
      sourceReferences: [ref('glucose')],
    },
  ]);
});

test('an exception day ranks signals and ties bounded actions to each one', () => {
  const summary = composeDailyReportFocus({
    priority: [],
    candidates: [
      {
        text: '합성 누락',
        sourceReferences: [ref('dose')],
        role: 'exception',
        followUpText: '합성 복약 기록 행동',
      },
      {
        text: '합성 증상 후속',
        sourceReferences: [ref('symptom')],
        role: 'follow_up',
      },
    ],
    comparisons: [
      {
        text: '합성 체중 변화',
        sourceReferences: [ref('weight')],
        followUpText: '합성 재측정 행동',
      },
    ],
    similar: () => [metric('심박수', '합성 심박수 비교', 'pulse')],
    gaps: () => [metric('혈압', '합성 혈압 값', 'pressure')],
  });
  const parsed = DailyReportOutputSchema.shape.supportedContext.parse(summary);
  expect(dailyReportMainClaims(parsed, true).map(item => item.focus)).toEqual([
    'takeaway',
    'change',
    'similar',
    'observation',
    'follow_up',
    'follow_up',
    'follow_up',
  ]);
  expect(summary[0]?.text).toBe('합성 누락');
  // An in-range metric on a signal day is named once, without its value.
  expect(summary.find(item => item.focus === 'similar')).toEqual({
    focus: 'similar',
    text: '심박수 기록은 최근 같은 출처의 관측 범위 안이라 평소 흐름과 비슷해 보여요.',
    sourceReferences: [ref('pulse')],
  });
  expect(summary.find(item => item.focus === 'observation')).toEqual({
    focus: 'observation',
    text: '합성 혈압 값',
    sourceReferences: [ref('pressure')],
  });
  // Reviewed symptom follow-up outranks evidence-tied actions; the bound
  // keeps the comparison follow-up without adding a missing-history prompt.
  expect(
    summary.filter(item => item.focus === 'follow_up').map(item => item.text),
  ).toEqual(['합성 증상 후속', '합성 복약 기록 행동', '합성 재측정 행동']);
});

test('systolic and diastolic readings are named once as blood pressure', () => {
  const summary = composeDailyReportFocus({
    priority: [],
    candidates: [
      {
        text: '합성 진료 일정 안내',
        sourceReferences: [ref('visit')],
        role: 'follow_up',
        scheduleOnly: true,
      },
    ],
    comparisons: [],
    similar: () => [
      metric('수축기 혈압', '합성 수축기 비교', 'systolic'),
      metric('이완기 혈압', '합성 이완기 비교', 'diastolic'),
    ],
    gaps: () => [],
  });
  expect(summary[0]?.text).toContain('오늘 혈압 기록은');
  expect(summary[0]?.text).not.toContain('수축기');
  // A generic visit reminder is not tomorrow's action.
  expect(summary.slice(1)).toEqual([
    {
      focus: 'follow_up',
      text: expect.stringContaining('같은 기기로 혈압 측정을 기록'),
      sourceReferences: [ref('systolic'), ref('diastolic')],
    },
  ]);
});

test('main claims keep each focus in its own rank, with gaps before observations', () => {
  const focuses = [
    'follow_up',
    'observation',
    'gap',
    'similar',
    'change',
    'takeaway',
  ] as const;
  const claims = focuses.map(focus => ({
    text: `합성 ${focus}`,
    focus,
    sourceReferences: [ref(focus)],
  }));
  expect(dailyReportMainClaims(claims).map(item => item.focus)).toEqual([
    'takeaway',
    'change',
    'similar',
    'gap',
    'observation',
    'follow_up',
  ]);
});

test('a plain day keeps one reviewed action without repeating its observation', () => {
  const pulse = metric('심박수', '합성 심박수 값', 'pulse');
  const action = {
    role: 'follow_up' as const,
    text: '기록에 근거한 합성 후속 항목',
    sourceReferences: [ref('pulse')],
  };
  const summary = composeDailyReportFocus({
    priority: [],
    candidates: [action, action, { ...action, text: pulse.text }],
    comparisons: [],
    uncompared: () => [pulse],
  });

  expect(summary).toEqual([
    {
      focus: 'takeaway',
      text: pulse.text,
      sourceReferences: pulse.sourceReferences,
    },
    {
      focus: 'follow_up',
      text: action.text,
      sourceReferences: action.sourceReferences,
    },
  ]);
});

test('readback drops only exact old deterministic suffixes and keeps citations', () => {
  const sleep = '기록된 수면 시간은 합성 값이에요.';
  const pulse = '기록된 심박수는 합성 값이에요.';
  const sourceReferences = [ref('sample')];
  const claims = dailyReportMainClaims([
    {
      text: t('dailyReport.assessment.sleepMeaning', { duration: sleep }),
      focus: 'observation',
      sourceReferences,
    },
    {
      text: t('dailyReport.assessment.uncomparedMeaning', {
        observation: pulse,
      }),
      focus: 'observation',
      sourceReferences,
    },
    {
      text: '사용자가 기록 누락 여부를 물었어요.',
      focus: 'observation',
      sourceReferences,
    },
  ]);
  expect(claims).toEqual(
    [sleep, pulse, '사용자가 기록 누락 여부를 물었어요.'].map(text => ({
      text,
      focus: 'observation',
      sourceReferences,
    })),
  );
});

test('historical observation-only reports preserve their unfocused layout contract', () => {
  const original = [
    { text: '확인한 합성 기록', sourceReferences: [ref('first')] },
  ];
  expect(dailyReportMainClaims(original)).toBe(original);
});
