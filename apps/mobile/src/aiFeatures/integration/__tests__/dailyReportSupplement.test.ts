import { answerNotice } from '../../../ragConversation/answerNotices';
import { createDailyReportContext } from '../../../healthEvidence/healthContext/dailyReportContext';
import { createDailyReportCalendarWindow } from '../../../healthEvidence/healthContext/dailyReportWindow';
import { parseDailyReportLineage } from '../../../storage/dailyReportLineage';
import { validateDailyReportCompletion } from '../../../storage/dailyReportValidation';
import { dailyReportConsentRequest } from '../dailyReportConsentRequest';
import {
  dailyReportMealCitations,
  dailyReportRevision,
  dailyReportSupplement,
  withDailyReportSupplement,
} from '../dailyReportSupplement';

const window = createDailyReportCalendarWindow({
  localDate: '2035-01-01',
  timeZone: 'UTC',
  requestedAt: '2035-01-01T12:00:00Z',
});
if (window.status !== 'ready') throw new Error('Invalid synthetic day');
const day = window.context;
const local = {
  source: 'manual',
  recordId: 'synthetic-observation',
  revision: 'synthetic-revision',
  occurrence: { startInclusive: '2035-01-01T01:00:00Z' },
  ingestedAt: '2035-01-01T01:00:00Z',
};
const meals = {
  modelFacts: [{ time: '1월 1일 08:00', slot: '아침', menuNames: ['미역국'] }],
  sources: [
    {
      id: 'synthetic-meal',
      label: '식단 기록 · 1월 1일 08:00 아침',
      occurredAt: '2035-01-01T08:00:00.000Z',
    },
  ],
  omittedCount: 0,
  exclusion: '식단 기록 1건(1월 1일 저녁)은 메뉴를 확인하지 못했어요.',
};
const supplement = dailyReportSupplement({
  observations: [{ id: 'image-1', visualObservation: '손등의 붉은 부위' }],
  presentation: {
    sources: [
      {
        id: 'image-1',
        replyId: 'photo-reply:' + '1'.repeat(32),
        position: 1,
        label: '대화 사진 · 첨부일 2035-01-01',
        submittedAt: '2035-01-01T03:00:00.000Z',
      },
    ],
    omission: answerNotice('evidenceSource.conversationPhotos', {
      count: 1,
      dates: '2035-01-01',
      reason: '권한이 없음',
    }),
  },
  meals,
  day,
  current: () => true,
  reprove: async () => true,
})!;

test('photo and meal facts keep labels, dates and menu text only, and notices stay app-written', () => {
  expect(supplement.facts.map(f => f.text)).toEqual([
    '대화 사진 · 첨부일 2035-01-01: 손등의 붉은 부위',
    '식단 기록 · 1월 1일 08:00 아침: 미역국',
  ]);
  expect(supplement.facts[1]?.modelText).toMatch(/영양값은 기록되지 않았/);
  expect(supplement.facts.map(f => f.modelText).join(' ')).not.toMatch(
    /kcal|칼로리|단백질|권한이 없음|메뉴를 확인하지 못했/,
  );
  expect(supplement.notices.map(n => n.text)).toEqual([
    expect.stringMatching(/^사진 1장/),
    meals.exclusion,
  ]);
  expect(supplement.includesMeals).toBe(true);
});

test('a saved context admits the evidence, cites it and keeps it out of the local lineage', () => {
  const context = createDailyReportContext(
    day,
    {
      revision: dailyReportRevision(
        'synthetic-snapshot',
        undefined,
        supplement,
      ),
      mutationGeneration: 0,
      deletionGeneration: 0,
      records: [local, ...supplement.records],
      coverage: [],
    },
    { providerId: 'synthetic-local', modelId: 'synthetic-model' },
  );
  const supportedContext = withDailyReportSupplement([], supplement);
  const observations = dailyReportMealCitations(supplement);
  expect(supportedContext.map(c => c.section)).toEqual([
    'history',
    'limits',
    'limits',
  ]);
  expect(observations).toEqual([
    {
      section: 'history',
      text: supplement.facts[1]!.text,
      sourceReferences: supplement.facts[1]!.sourceReferences,
    },
  ]);
  const checked = validateDailyReportCompletion(
    context,
    {
      status: 'completed',
      report: {
        schemaVersion: 1,
        identity: context.identity,
        generatedAt: day.generationCutoff,
        observations,
        supportedContext,
        coverage: [],
        focusedPresentation: true,
        followUpQuestions: [],
      },
    },
    'publication',
  );
  expect(checked?.report.supportedContext.map(c => c.text)).toEqual(
    supportedContext.map(c => c.text),
  );
  const lineage = [
    {
      source: local.source,
      recordId: local.recordId,
      localId: local.recordId,
      revision: local.revision,
      kind: 'health_observation',
    },
  ];
  expect(parseDailyReportLineage(checked!.context, lineage)).toEqual(lineage);
  expect(dailyReportRevision('synthetic-snapshot', undefined, undefined)).toBe(
    'synthetic-snapshot',
  );
});

test.each([
  [false, false, 'daily-report-analysis-v2'],
  [true, false, 'daily-report-calendar-analysis-v2'],
  [false, true, 'daily-report-meals-analysis-v2'],
  [true, true, 'daily-report-calendar-meals-analysis-v2'],
])(
  'calendar %s and meals %s dispatch under %s',
  (includesSystemCalendar, includesMeals, policyVersion) => {
    const request = dailyReportConsentRequest(
      {
        provider: { id: 'synthetic' },
        modelId: 'synthetic-model',
        recipient: 'Synthetic',
        remoteProcessing: true,
      } as never,
      'synthetic-run',
      { includesSystemCalendar, includesMeals },
      { messages: [] } as never,
      new AbortController().signal,
    );
    expect(request.consentScope).toEqual({
      purpose: 'daily_report',
      policyVersion,
      dataCategories: [
        'health_records',
        ...(includesSystemCalendar ? ['calendar_plans'] : []),
        ...(includesMeals ? ['meal_records'] : []),
      ],
    });
  },
);
