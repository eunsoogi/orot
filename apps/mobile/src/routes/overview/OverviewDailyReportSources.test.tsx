import {
  createDailyReportIdentity,
  type DailyReportSourceRecord,
} from '@orot/domain';
import type { ComponentProps } from 'react';
import { AppState } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { formatDate } from '../../i18n';
import { SavedDailyReportSources } from '../../generatedReports/SavedDailyReportSources';
import * as dailyIdentity from '../../aiFeatures/integration/dailyReportTodayIdentity';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import { OverviewDailyReportNativeBody } from './OverviewDailyReportNativeBody';

const timeZone = 'Asia/Seoul';
const options = { timeZone, day: 'numeric', month: 'numeric' } as const;
const date = (value: string) => formatDate(new Date(value), options);
const record = (
  source: string,
  startInclusive: string,
  endExclusive?: string,
): DailyReportSourceRecord => ({
  source,
  recordId: startInclusive,
  revision: 'synthetic-revision',
  ingestedAt: startInclusive,
  occurrence: { startInclusive, endExclusive },
});

test('shows true saved source dates per category, in the stored timezone', async () => {
  const first = '2026-11-05T15:00:00Z'; // November 6 in Seoul
  const end = '2026-11-10T15:00:00Z'; // November 11 midnight, excluded
  const symptom = '2026-11-08T16:00:00Z';
  await render(
    <SavedDailyReportSources
      timeZone={timeZone}
      records={[
        record('health_observation', '2026-11-10T10:00:00Z', end),
        record('health_observation', first),
        record('symptom_entry', symptom),
      ]}
    />,
  );
  expect(screen.getByText('건강 측정')).toBeTruthy();
  const lastIncluded = new Date(Date.parse(end) - 1).toISOString();
  expect(
    screen.getByText(`${date(first)} – ${date(lastIncluded)}`),
  ).toBeTruthy();
  expect(screen.queryByText(`${date(first)} – ${date(end)}`)).toBeNull();
  expect(screen.getByText(date(symptom))).toBeTruthy();
});

test('no saved records or timezone does not invent a source period', async () => {
  const when = '2026-11-08T16:00:00Z';
  const view = await render(<SavedDailyReportSources timeZone={timeZone} />);
  expect(screen.queryByText('기록 출처')).toBeNull();
  await view.rerender(
    <SavedDailyReportSources records={[record('health_observation', when)]} />,
  );
  expect(screen.getByText('건강 측정')).toBeTruthy();
  expect(screen.queryByText(date(when))).toBeNull();
});

test('legacy malformed intervals keep category labels without fabricating dates', async () => {
  await render(
    <SavedDailyReportSources
      timeZone={timeZone}
      records={[
        { source: 'health_observation' },
        { source: 'symptom_entry', occurrence: null },
        { source: 'dose_event', occurrence: { startInclusive: '12/1/2044' } },
        {
          source: 'calendar',
          occurrence: {
            startInclusive: '2044-12-01T08:00:00Z',
            endExclusive: '2044-12-01T07:00:00Z',
          },
        },
        record('medical_document', '2044-12-02T10:00:00Z'),
      ]}
    />,
  );
  expect(screen.getByText('건강 측정')).toBeVisible();
  expect(screen.queryByText(date('2044-12-02T10:00:00Z'))).toBeNull();
  await fireEvent.press(
    screen.getByRole('button', { name: '근거 3개 더 보기' }),
  );
  expect(screen.getByText(date('2044-12-02T10:00:00Z'))).toBeVisible();
  expect(screen.queryAllByRole('button')).toHaveLength(0);
  expect(screen.queryByText(date('2044-12-01T08:00:00Z'))).toBeNull();
});

test('the retained Daily detail hides retired report source actions and ignores a late deletion', async () => {
  const identity = createDailyReportIdentity('2035-01-01', 'UTC');
  const restorePhase = AppState.currentState;
  AppState.currentState = 'active';
  const today = jest
    .spyOn(dailyIdentity, 'todayIdentity')
    .mockReturnValue(identity);
  const summary = '합성 일일 요약 내용을 그대로 보여줘요.';
  const value = {
    context: { identity, generationCutoff: '2035-01-01T00:00:00.000Z' },
    report: {
      generatedAt: '2035-01-01T00:00:00.000Z',
      supportedContext: [],
      observations: [
        {
          text: summary,
          sourceReferences: [
            { source: 'health_observation', recordId: 'synthetic' },
          ],
        },
      ],
      followUpQuestions: [],
      coverage: [],
    },
    runId: 'synthetic-run',
    revision: 1,
  };
  let actionsCurrent = true;
  const retire = jest.fn();
  let result!: (value: { status: 'deleted' }) => void;
  const resolve = jest.fn(
    () =>
      new Promise<{ status: 'deleted' }>(done => {
        result = done;
      }),
  );
  type Props = ComponentProps<typeof OverviewDailyReportNativeBody>;
  const subscribe = () => () => {};
  const lease = {
    current: () => ({ value }),
    captureActions: () => () => actionsCurrent,
    subscribe,
    retire,
    openCitation: jest.fn(),
  } as unknown as Props['lease'];
  const sharedPublication = {
    subscribeScene: subscribe,
    subscribe,
    epoch: () => 1,
  } as unknown as Props['sharedPublication'];
  const store = createConversationSessions();
  const onOpenSource = jest.fn(() => null);
  const props: Props = {
    lease,
    sharedPublication,
    store,
    sessionId: store.getSnapshot().activeId,
    sessionCurrent: () => true,
    isCurrent: () => true,
    confirmProtection: async () => true,
    onOpenSource,
    services: { dailyReportSources: resolve, sendRagMessage: jest.fn() },
  };
  const title = 'overview-daily-report-source-detail-sources';
  try {
    const view = await render(<OverviewDailyReportNativeBody {...props} />);
    await fireEvent.press(await screen.findByTestId(title));
    expect(resolve).toHaveBeenCalledWith(
      identity,
      'synthetic-run',
      1,
      expect.any(AbortSignal),
      'presentation',
    );
    actionsCurrent = false;
    await view.rerender(<OverviewDailyReportNativeBody {...props} />);
    await act(() => result({ status: 'deleted' }));
    expect(retire).not.toHaveBeenCalled();
    expect(onOpenSource).not.toHaveBeenCalled();
    expect(
      screen.queryByTestId(title, { includeHiddenElements: true }),
    ).toBeNull();
    expect(
      screen.getByText(summary, { includeHiddenElements: true }),
    ).toBeOnTheScreen();
    actionsCurrent = true;
    await view.rerender(<OverviewDailyReportNativeBody {...props} />);
    expect(screen.getByText(summary)).toBeVisible();
    expect(screen.getByTestId(title)).toBeEnabled();
    expect(screen.queryByText('저장됨')).toBeNull();
  } finally {
    store.dispose();
    today.mockRestore();
    AppState.currentState = restorePhase;
  }
});
