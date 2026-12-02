import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { AppState, Platform, Text } from 'react-native';
import type { ReactNode } from 'react';
import { createDailyReportIdentity } from '@orot/domain';
import type { EvidenceReference } from '@orot/agent-runtime';
import { createNavigationController } from '../../../navigation/navigationController';
import { conversationExecutionNative } from '../../../ragConversation/conversationExecutionNative';
import type { ConversationExecutionEvent } from '../../../ragConversation/conversationExecutionLease';
import { notifyLocalSourceDeleted } from '../../../storage/localDataClearEvents';
import { ConversationSavedReportMessage } from '../ConversationSavedReportMessage';
import { DailyReportSourceSheetTestStatus } from '../DailyReportConversationSourceLinks';
import { DailyReportSourceResolverContext } from '../DailyReportSourceLinks';
import { DailyReportSourceSheetScopeProvider } from '../DailyReportSourceSheetScope';
import type { AiFeatureServices } from '../featureServices';

jest.mock('../../../ragConversation/conversationExecutionNative');
const identity = createDailyReportIdentity('2035-01-01', 'UTC')!;
const target = { identity, runId: 'synthetic-report', revision: 1 };
const sheetID = 'conversation-daily-report-source-sheet';
const loadingID = 'ai-feature-source-loading';
const source = { evidenceId: 'synthetic-list-alias' } as EvidenceReference;
const fresh = { evidenceId: 'synthetic-current-alias' } as EvidenceReference;
const baseResult = { status: 'current' as const, sources: [source] };
type SourceResult = Awaited<
  ReturnType<NonNullable<AiFeatureServices['dailyReportSources']>>
>;

async function mount(testStatus: ReactNode = null) {
  AppState.currentState = 'active';
  Platform.OS = 'ios';
  const listeners = new Set<(event: ConversationExecutionEvent) => void>();
  let unlocked = true;
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => 'active',
    begin: async () => false,
    isActive: async () => false,
    protectedDataAvailable: async () => unlocked,
    end: () => {},
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  });
  let finish!: (result: SourceResult) => void;
  let pendingSignal: AbortSignal | undefined;
  const resolve = jest.fn<
    ReturnType<NonNullable<AiFeatureServices['dailyReportSources']>>,
    Parameters<NonNullable<AiFeatureServices['dailyReportSources']>>
  >(async (...args) => {
    const [, , , signal, mode] = args;
    if (mode !== 'presentation') return { status: 'current', sources: [fresh] };
    pendingSignal = signal;
    return new Promise<SourceResult>(done => {
      finish = done;
    });
  });
  const start = jest.fn();
  let actualTarget = target;
  const services = {
    dailyReport: {
      start,
      lookup: async () => ({
        status: 'saved',
        runId: actualTarget.runId,
        revision: actualTarget.revision,
        context: { identity, generationCutoff: '2035-01-01T12:00:00Z' },
        report: {
          coverage: [],
          followUpQuestions: [],
          supportedContext: [{ text: 'Synthetic saved analysis' }],
          observations: [],
        },
      }),
    },
    dailyReportSources: resolve,
  } as unknown as AiFeatureServices;
  const navigation = createNavigationController<'conversation' | 'settings'>(
    'conversation',
  );
  const key = navigation.getSnapshot().currentRoute.key;
  const current = () => navigation.getSnapshot().currentRoute.key === key;
  const owner = Object.assign(current, {
    route: { isCurrent: current, subscribe: navigation.subscribe },
  });
  const opened = jest.fn();
  const viewFor = (item = target) => (
    <DailyReportSourceResolverContext.Provider value={resolve}>
      <DailyReportSourceSheetScopeProvider owner={owner}>
        <DailyReportSourceSheetTestStatus.Provider value={testStatus}>
          <ConversationSavedReportMessage
            target={item}
            services={services}
            onOpenSource={opened}
          />
        </DailyReportSourceSheetTestStatus.Provider>
      </DailyReportSourceSheetScopeProvider>
    </DailyReportSourceResolverContext.Provider>
  );
  const view = await render(viewFor());
  await screen.findByText(/Synthetic saved analysis/);
  const tap = async () => {
    await fireEvent.press(screen.getByText('기록 출처 확인'));
    expect(screen.getByTestId(sheetID)).toBeVisible();
    expect(screen.getByTestId(loadingID)).toBeVisible();
    expect(screen.queryByText('기록 출처 1 열기')).toBeNull();
    expect(pendingSignal).toBeUndefined();
    await fireEvent(screen.getByTestId('ai-feature-source-detail'), 'layout');
    expect(pendingSignal).toBeDefined();
    expect(pendingSignal?.aborted).toBe(false);
  };
  return {
    tap,
    opened,
    start,
    resolve,
    signal: () => pendingSignal,
    settle: (result = baseResult as SourceResult) => act(() => finish(result)),
    leave: () => act(() => navigation.replace('settings')),
    replace: async () => {
      actualTarget = { ...target, runId: 'replacement-report', revision: 2 };
      await view.rerender(viewFor(actualTarget));
    },
    lock: () =>
      act(() => {
        unlocked = false;
        listeners.forEach(listener =>
          listener({ kind: 'protectedData', available: false }),
        );
      }),
  };
}

const phase = AppState.currentState;
const platform = Platform.OS;
afterEach(() => {
  AppState.currentState = phase;
  Platform.OS = platform;
  jest.useRealTimers();
  jest.clearAllMocks();
});

test('tap makes Loading visible before the held presentation lookup and forwards only an alias re-proved after native dismissal', async () => {
  jest.useFakeTimers();
  const f = await mount();
  const pressAt = Date.now();
  await f.tap();
  expect(Date.now()).toBe(pressAt);
  await act(() => jest.advanceTimersByTime(1_250));
  expect(screen.getByTestId(loadingID)).toBeVisible();
  expect(screen.queryByText('기록 출처 1 열기')).toBeNull();
  await f.settle();
  expect(Date.now() - pressAt).toBe(1_250);
  expect(screen.queryByTestId(loadingID)).toBeNull();
  const dismiss = screen.getByTestId(sheetID).props.onDismiss;
  await fireEvent.press(screen.getByText('기록 출처 1 열기'));
  expect(f.opened).not.toHaveBeenCalled();
  expect(f.resolve).toHaveBeenCalledTimes(2);
  await act(() => {
    dismiss();
    dismiss();
  });
  expect(f.opened.mock.calls).toEqual([[fresh]]);
  expect(f.resolve).toHaveBeenCalledTimes(3);
  expect(f.start).not.toHaveBeenCalled();
});

test.each(['close', 'lock', 'deletion', 'replacement', 'route'] as const)(
  '%s retires the exact held presentation before any links can surface',
  async reason => {
    const f = await mount();
    await f.tap();
    if (reason === 'close')
      await fireEvent.press(
        screen.getByTestId('conversation-personal-source-close'),
      );
    else if (reason === 'lock') await f.lock();
    else if (reason === 'deletion') await act(() => notifyLocalSourceDeleted());
    else if (reason === 'replacement') await f.replace();
    else await f.leave();
    expect(f.signal()?.aborted).toBe(true);
    await f.settle();
    expect(screen.queryByTestId(sheetID)).toBeNull();
    expect(screen.queryByText('기록 출처 1 열기')).toBeNull();
    expect(f.opened).not.toHaveBeenCalled();
    expect(f.start).not.toHaveBeenCalled();
  },
);

test('an eligible sheet shows unavailability instead of a source when resolution fails', async () => {
  const f = await mount();
  await f.tap();
  await f.settle({ status: 'unavailable' });
  expect(screen.getByTestId('ai-feature-source-unavailable')).toBeVisible();
  expect(screen.queryByText('기록 출처 1 열기')).toBeNull();
  expect(f.opened).not.toHaveBeenCalled();
});

test('a selected member cannot hand off after lock before native dismissal', async () => {
  const f = await mount();
  await f.tap();
  await f.settle();
  const dismiss = screen.getByTestId(sheetID).props.onDismiss;
  await fireEvent.press(screen.getByText('기록 출처 1 열기'));
  await f.lock();
  await act(() => dismiss());
  expect(f.resolve).toHaveBeenCalledTimes(2);
  expect(f.opened).not.toHaveBeenCalled();
});

test('an opt-in read status is a descendant of the active source sheet', async () => {
  jest.useFakeTimers();
  const marker = 'saved-report-source-held-read';
  const f = await mount(<Text testID={marker}>Held source read</Text>);
  expect(screen.queryByTestId(marker)).toBeNull();
  await f.tap();
  expect(within(screen.getByTestId(sheetID)).getByTestId(marker)).toBeVisible();
  await fireEvent.press(
    screen.getByTestId('conversation-personal-source-close'),
  );
  expect(screen.queryByTestId(marker)).toBeNull();
  await f.settle();
});
