import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState, Platform, type AppStateStatus } from 'react-native';
import type { ReactNode } from 'react';
import { createDailyReportIdentity } from '@orot/domain';
import type { EvidenceReference } from '@orot/agent-runtime';
import { createNavigationController } from '../../../navigation/navigationController';
import { conversationExecutionNative } from '../../../ragConversation/conversationExecutionNative';
import type { ConversationExecutionEvent } from '../../../ragConversation/conversationExecutionLease';
import { installReportAppState } from '../../../routes/testSupport/generatedReportPublicSourceFixture';
import { ConversationSavedReportMessage } from '../ConversationSavedReportMessage';
import { DailyReportSourceSheetTestStatus } from '../DailyReportConversationSourceLinks';
import { DailyReportSourceResolverContext } from '../DailyReportSourceLinks';
import { DailyReportSourceSheetScopeProvider } from '../DailyReportSourceSheetScope';
import type { AiFeatureServices } from '../featureServices';

const identity = createDailyReportIdentity('2035-01-01', 'UTC')!;
const target = { identity, runId: 'synthetic-report', revision: 1 };
export const sheetID = 'conversation-daily-report-source-sheet';
export const loadingID = 'ai-feature-source-loading';
const source = { evidenceId: 'synthetic-list-alias' } as EvidenceReference;
export const fresh = {
  evidenceId: 'synthetic-current-alias',
} as EvidenceReference;
export const baseResult = { status: 'current' as const, sources: [source] };
type SourceResult = Awaited<
  ReturnType<NonNullable<AiFeatureServices['dailyReportSources']>>
>;

export function ownedResult(
  presentationOwnerCurrent: () => boolean,
): SourceResult {
  return {
    ...baseResult,
    presentation: { statistics: [], directSources: [0], otherSources: [] },
    presentationOwnerCurrent,
  };
}

export async function mount(testStatus: ReactNode = null) {
  AppState.currentState = 'active';
  const move = installReportAppState();
  Platform.OS = 'ios';
  const listeners = new Set<(event: ConversationExecutionEvent) => void>();
  let unlocked = true;
  const proof = jest.fn(async (): Promise<boolean | null> => unlocked);
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () =>
      AppState.currentState === 'active' ? 'active' : 'inactive',
    begin: async () => false,
    isActive: async () => false,
    protectedDataAvailable: proof,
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
    // Drive the presentation receipt explicitly. In production, the fallback
    // may already have fired by the time a slow test worker inspects the UI.
    jest.useFakeTimers();
    try {
      await fireEvent.press(screen.getByText('기록 출처 확인'));
      expect(screen.getByTestId(sheetID)).toBeVisible();
      expect(screen.getByTestId(loadingID)).toBeVisible();
      expect(screen.queryByText('기록 출처 1 열기')).toBeNull();
      expect(pendingSignal?.aborted ?? true).toBe(true);
      await fireEvent(screen.getByTestId('ai-feature-source-detail'), 'layout');
    } finally {
      jest.useRealTimers();
    }
    expect(pendingSignal).toBeDefined();
    expect(pendingSignal?.aborted).toBe(false);
  };
  return {
    tap,
    move: async (phase: AppStateStatus) => {
      await move(phase);
      if (phase !== 'active')
        await act(() =>
          listeners.forEach(listener => listener({ kind: 'phase' })),
        );
    },
    waitForProof: () => proof.mockResolvedValueOnce(null),
    opened,
    start,
    resolve,
    signal: () => pendingSignal,
    settle: (result = baseResult as SourceResult) => act(() => finish(result)),
    leave: () => act(() => navigation.replace('settings')),
    rerender: () => view.rerender(viewFor(actualTarget)),
    reopen: async () => {
      await view.unmount();
      await render(viewFor(actualTarget));
    },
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
