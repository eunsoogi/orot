import { createDailyReportContext } from '../../healthEvidence/healthContext/dailyReportContext';
import { createDailyReportCalendarWindow } from '../../healthEvidence/healthContext/dailyReportWindow';
import {
  dailyReportProviderFixture,
  dailyReportRequestFixture,
  dailyReportSourceSnapshotFixture,
} from '../../healthEvidence/healthContext/testSupport/dailyReportContextFixture';
import { validateDailyReportCompletion } from '../dailyReportValidation';

const calendar = createDailyReportCalendarWindow(dailyReportRequestFixture);
if (calendar.status !== 'ready')
  throw new Error('Invalid synthetic calendar fixture.');
const context = createDailyReportContext(
  calendar.context,
  dailyReportSourceSnapshotFixture,
  dailyReportProviderFixture,
);
const output = {
  schemaVersion: 1 as const,
  identity: context.identity,
  generatedAt: '2026-03-08T16:16:00.000Z',
  observations: [
    {
      text: 'Synthetic observation',
      sourceReferences: [
        { source: 'healthkit.phone', recordId: 'steps-phone' },
      ],
    },
  ],
  supportedContext: [],
  coverage: context.sourceSnapshot.coverage,
  followUpQuestions: [],
};

test('accepts a completed report grounded in the input snapshot', () => {
  expect(
    validateDailyReportCompletion(context, {
      status: 'completed',
      report: output,
    }),
  ).not.toBeNull();
});

test('rejects incomplete, mismatched, ungrounded and misleading completions', () => {
  expect(
    validateDailyReportCompletion(context, {
      status: 'failed',
      code: 'timeout',
      retryable: true,
    }),
  ).toBeNull();
  expect(
    validateDailyReportCompletion(context, {
      status: 'completed',
      report: { ...output, identity: { ...output.identity, key: 'wrong' } },
    }),
  ).toBeNull();
  expect(
    validateDailyReportCompletion(context, {
      status: 'completed',
      report: { ...output, generatedAt: '2026-03-08T16:00:00Z' },
    }),
  ).toBeNull();
  expect(
    validateDailyReportCompletion(context, {
      status: 'completed',
      report: { ...output, coverage: [] },
    }),
  ).toBeNull();
  expect(
    validateDailyReportCompletion(context, {
      status: 'completed',
      report: {
        ...output,
        observations: [
          {
            text: 'Synthetic',
            sourceReferences: [
              { source: 'healthkit.watch', recordId: 'steps-phone' },
            ],
          },
        ],
      },
    }),
  ).toBeNull();
});

test.each([
  '수면 시간을 알 수 없어요.',
  '기록된 수면은 3시간이에요. 얼마나 잤는지는 알 수 없어요.',
  '기록된 수면 시간은 3시간이에요. 동기화되지 않았을 수 있어요.',
  '운동 여부는 확인하기 어려워요.',
  '운동을 했는지 알 수 없어요.',
])('retains limitations without matching activity evidence: %s', text => {
  const report = {
    ...output,
    supportedContext: [
      {
        section: 'model',
        text: 'AI 해석: ' + text,
        sourceReferences: output.observations[0]!.sourceReferences,
      },
    ],
  };
  expect(
    validateDailyReportCompletion(
      context,
      { status: 'completed', report },
      'publication',
    )?.report.supportedContext,
  ).toEqual(report.supportedContext);
});

test('reading an existing report leaves its original wording intact', () => {
  const report = {
    ...output,
    supportedContext: [
      {
        section: 'model',
        text: 'AI 해석: 걸음 수가 집계에서 빠졌을 가능성이 있어요.',
        sourceReferences: output.observations[0]!.sourceReferences,
      },
    ],
  };
  expect(
    validateDailyReportCompletion(context, { status: 'completed', report })
      ?.report.supportedContext,
  ).toEqual(report.supportedContext);
});
