import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { createDailyReportIdentity } from '@orot/domain';
import { t } from '../../../i18n';
import { DailyReportRoute } from '../DailyReportRoute';
import type { createDailyReportFeature } from '../dailyReportFeature';

type Feature = ReturnType<typeof createDailyReportFeature>;
type Identity = ReturnType<typeof createDailyReportIdentity>;

test('a restored report reference never displays a replacement revision as its saved result', async () => {
  const identity = createDailyReportIdentity('2023-11-15', 'Asia/Seoul');
  const feature = fixture(current => ({
    status: 'saved',
    runId: 'replacement',
    revision: 4,
    context: { identity: current, generationCutoff: '2023-11-15T03:00:00Z' },
    report: {
      generatedAt: '2023-11-15T03:01:00Z',
      observations: [{ text: 'replacement content' }],
      supportedContext: [],
      followUpQuestions: [],
      coverage: [],
    },
  }));
  await render(
    <DailyReportRoute
      feature={feature as unknown as Feature}
      initialIdentity={identity}
      expectedReport={{ identity, runId: 'original', revision: 3 }}
      providerSelection={null}
      onBack={jest.fn()}
      onChat={jest.fn()}
      inline
    />,
  );
  // Read as saved: no "changed" notice, and never a replacement revision.
  await waitFor(() => expect(feature.lookup).toHaveBeenCalled());
  expect(feature.lookup.mock.calls[0]?.[2]).toBe('overview-presentation');
  expect(screen.queryByText(t('dailyReport.stale'))).toBeNull();
  expect(screen.queryByText(t('dailyReport.staleShort'))).toBeNull();
  expect(screen.queryByText('replacement content')).toBeNull();
  expect(feature.start).not.toHaveBeenCalled();
});

function fixture(lookup: (identity: Identity) => unknown) {
  return {
    lookup: jest.fn(
      async (identity: Identity, _signal?: AbortSignal, _mode?: string) =>
        lookup(identity),
    ),
    preview: jest.fn<
      ReturnType<Feature['preview']>,
      Parameters<Feature['preview']>
    >(async () => ({ status: 'not_today' })),
    start: jest.fn(() => ({
      status: 'started',
      cancel: jest.fn(),
      result: Promise.resolve({
        status: 'failed',
        code: 'provider_unavailable',
      }),
    })),
    active: jest.fn(() => null),
    retain: jest.fn(() => () => {}),
  };
}

test.each([
  [
    { status: 'deleted' },
    '저장된 보고서를 찾을 수 없어요. 보고서나 출처 기록이 삭제되었을 수 있어요.',
  ],
  [
    { status: 'error' },
    '저장된 보고서를 확인하지 못했어요. 다시 시도해 주세요.',
  ],
])(
  'distinguishes unavailable saved results from a missing report',
  async (result, message) => {
    const feature = fixture(() => result);
    await render(
      <DailyReportRoute
        feature={feature as unknown as Feature}
        initialIdentity={createDailyReportIdentity('2023-11-15', 'Asia/Seoul')}
        providerSelection={null}
        onBack={jest.fn()}
        onChat={jest.fn()}
      />,
    );
    expect(await screen.findByText(message)).toBeTruthy();
    expect(screen.queryByText(/이 날짜에 저장된 보고서가 없어요/u)).toBeNull();
    expect(feature.start).not.toHaveBeenCalled();
  },
);

test('a failed explicit regeneration keeps the existing saved revision available', async () => {
  const feature = fixture(identity => ({
    status: 'saved',
    runId: 'previous',
    revision: 3,
    context: { identity, generationCutoff: '2026-11-09T03:00:00Z' },
    report: {
      generatedAt: '2026-11-09T03:01:00Z',
      observations: [{ text: '이전에 저장된 합성 기록' }],
      supportedContext: [],
      followUpQuestions: [],
      coverage: [],
    },
  }));
  await render(
    <DailyReportRoute
      feature={feature as unknown as Feature}
      providerSelection={null}
      onBack={jest.fn()}
      onChat={jest.fn()}
    />,
  );
  await screen.findByText('저장된 버전 3');
  expect(feature.start).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByText('다시 요약하기'));
  expect(feature.start).toHaveBeenCalledWith(expect.anything(), {
    kind: 'revise',
    expectedRunId: 'previous',
  });
  await screen.findByRole('alert');
  expect(screen.getByText('저장된 버전 3')).toBeTruthy();
  await fireEvent.press(screen.getByText('근거 기록 보기'));
  expect(screen.getByText('이전에 저장된 합성 기록')).toBeTruthy();
  expect(screen.getByText('다시 요약하기')).toBeTruthy();
});

test('a source revision change after regeneration hides the prior saved report', async () => {
  let lookups = 0;
  const feature = fixture(identity => {
    lookups += 1;
    return lookups === 1
      ? {
          status: 'saved',
          runId: 'previous',
          revision: 3,
          context: {
            identity,
            generationCutoff: '2026-11-09T03:00:00Z',
            sourceSnapshot: {
              records: [
                {
                  source: 'health_observation',
                  recordId: 'synthetic-health-record',
                  revision: 'synthetic-revision',
                  occurrence: { startInclusive: '2026-11-09T01:00:00Z' },
                  ingestedAt: '2026-11-09T01:01:00Z',
                },
              ],
            },
          },
          report: {
            generatedAt: '2026-11-09T03:01:00Z',
            observations: [{ text: '이전에 저장된 합성 기록' }],
            supportedContext: [],
            followUpQuestions: [],
            coverage: [
              {
                source: 'health_observation',
                status: 'available',
                syncStatus: 'complete',
                lastSuccessfulAt: '2026-11-09T02:00:00Z',
                availableThrough: '2026-11-09T02:30:00Z',
                limitationCodes: [],
              },
            ],
          },
        }
      : { status: 'stale', runId: 'previous', revision: 3 };
  });
  feature.start = jest.fn(() => ({
    status: 'started' as const,
    cancel: jest.fn(),
    result: Promise.resolve({
      status: 'failed' as const,
      code: 'source_revision_changed',
    }),
  }));
  await render(
    <DailyReportRoute
      feature={feature as unknown as Feature}
      providerSelection={null}
      onBack={jest.fn()}
      onChat={jest.fn()}
    />,
  );
  await fireEvent.press(await screen.findByText('근거 기록 보기'));
  await screen.findByText('이전에 저장된 합성 기록');
  expect(screen.getByText('불러온 원본 기록 1건')).toBeTruthy();
  await fireEvent.press(screen.getByText('다시 요약하기'));
  // A fresh unavailable lookup uses the existing unavailable-report copy.
  await waitFor(() => expect(feature.lookup).toHaveBeenCalledTimes(2));
  expect(feature.lookup.mock.calls[1]?.[2]).toBe('overview-presentation');
  expect(await screen.findByText(t('dailyReport.staleShort'))).toBeVisible();
  expect(screen.getByText(t('dailyReport.sourceError'))).toBeVisible();
  expect(screen.getByText(t('dailyReport.regenerate'))).toBeEnabled();
  expect(screen.queryByText('이전에 저장된 합성 기록')).toBeNull();
  expect(screen.queryByText('불러온 원본 기록 1건')).toBeNull();
  expect(feature.start).toHaveBeenCalledTimes(1);
});

test('saved content appears during preview loading and survives retrying a failed preview', async () => {
  const feature = fixture(identity => ({
    status: 'saved',
    runId: 'previous',
    revision: 3,
    context: { identity, generationCutoff: '2026-11-09T03:00:00Z' },
    report: {
      generatedAt: '2026-11-09T03:01:00Z',
      observations: [{ text: '저장된 합성 기록' }],
      supportedContext: [],
      followUpQuestions: [],
      coverage: [],
    },
  }));
  let rejectPreview!: (error: Error) => void;
  feature.preview.mockImplementationOnce(
    () =>
      new Promise((_, reject) => {
        rejectPreview = reject;
      }),
  );
  await render(
    <DailyReportRoute
      feature={feature as unknown as Feature}
      providerSelection={null}
      onBack={jest.fn()}
      onChat={jest.fn()}
    />,
  );
  await fireEvent.press(screen.getByText('근거 기록 보기'));
  expect(screen.getByText('저장된 합성 기록')).toBeTruthy();
  await act(async () => rejectPreview(new Error('Synthetic preview failure')));
  await screen.findByRole('alert');
  await fireEvent.press(screen.getByRole('button', { name: '다시 확인' }));
  expect(screen.getByText('저장된 합성 기록')).toBeTruthy();
  expect(feature.lookup).toHaveBeenCalledTimes(1);
  expect(feature.preview).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole('alert')).toBeNull();
});
