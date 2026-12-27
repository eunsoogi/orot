import '../../../test-support/mocks/conversationExecution';
import { createManualHistoryRepository } from '@orot/storage';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { useEffect } from 'react';
import { AppState, Platform } from 'react-native';
import { ConversationSourcePresentationScopes } from '../../aiFeatures/integration/ConversationSourcePresentationScopes';
import { conversationSavedHistoryDisplayOption } from '../../aiFeatures/integration/conversationSavedHistoryDisplayOption';
import type { createDailyReportFeature } from '../../aiFeatures/integration/dailyReportFeature';
import { createDailyReportSourceResolver } from '../../aiFeatures/integration/dailyReportSources';
import type { AiFeatureLocalData } from '../../aiFeatures/integration/localData';
import { createSummaryArtifactDiscovery } from '../../aiFeatures/integration/summaryArtifactDiscovery';
import { t } from '../../i18n';
import { createNavigationController } from '../../navigation/navigationController';
import { createDailyReportStorage } from '../../storage/dailyReportStorage';
import {
  date,
  setup,
} from '../../storage/testSupport/conversationHistoryDisplayFixture';
import { ConversationScreen } from '../ConversationScreen';
import {
  ConversationSessionsProvider,
  useConversationSessions,
} from '../ConversationSessionsContext';
import { conversationExecutionNative } from '../conversationExecutionNative';
import { createConversationSessionRetention } from '../conversationSessionRetention';

import { saveReport } from '../testSupport/savedDailyReportSheetFixture';

const loading = 'ai-feature-source-loading';
const sheet = 'conversation-daily-report-source-sheet';
const sourceLabel = t('dailyReport.sourceLink', { number: 1 });

test.each(['release', 'dismiss', 'replace', 'delete'] as const)(
  'opens a restored Conversation report before its protected read settles (%s)',
  async action => {
    const f = await setup();
    const originalPhase = AppState.currentState;
    const originalPlatform = Platform.OS;
    AppState.currentState = 'active';
    Platform.OS = 'ios';
    jest.mocked(conversationExecutionNative).mockReturnValue({
      bridgeAvailable: true,
      currentPhase: () => 'active',
      protectedDataAvailable: async () => true,
      subscribe: () => () => {},
      begin: async () => false,
      isActive: async () => false,
      end: () => {},
    });
    let ui: Awaited<ReturnType<typeof render>> | undefined;
    try {
      const report = createDailyReportStorage(f.db);
      const first = await saveReport(f, report, 'first', 'UTC', date);
      const second =
        action === 'replace'
          ? await saveReport(
              f,
              report,
              'second',
              'Asia/Seoul',
              '2026-10-05T00:01:00.000Z',
            )
          : undefined;

      const data = {
        repository: { readRecord: f.repository.get },
        loadStaleArtifacts: async () => [],
        loadMemoryRecords: async () => [],
        manualHistory: createManualHistoryRepository(f.db),
      } as unknown as AiFeatureLocalData;
      const discovery = createSummaryArtifactDiscovery({
        database: f.db,
        storage: f.summaryStorage,
        data,
        registry: f.registry,
      });
      const held = new Map<
        string,
        { signal: AbortSignal; release: () => void }
      >();
      // Gate the actual discovery read, so SQLite still decides whether the source is current.
      data.summaryArtifactDiscovery = async () => ({
        ...discovery,
        async read(runId, signal, mode) {
          if (!signal)
            throw new Error('A protected read requires cancellation.');
          await new Promise<void>(release =>
            held.set(runId, { signal, release }),
          );
          return signal.aborted ? null : discovery.read(runId, signal, mode);
        },
      });
      const resolve = jest.fn(
        createDailyReportSourceResolver({
          data: async () => data,
          registry: f.registry,
          report: { lookup: report.lookup } as ReturnType<
            typeof createDailyReportFeature
          >,
        }),
      );
      const navigation = createNavigationController('conversation');
      const key = navigation.getSnapshot().currentRoute.key;
      const current = () => navigation.getSnapshot().currentRoute.key === key;
      const owner = Object.assign(current, {
        route: { isCurrent: current, subscribe: navigation.subscribe },
      });
      const replay = jest.fn(async () => {
        throw new Error('A display-only restore must not replay a turn.');
      });
      const send = jest.fn();
      const openSource = jest.fn();
      let attach!: () => Promise<unknown>;
      function RestoredConversation() {
        const sessions = useConversationSessions();
        useEffect(() => {
          attach = () => sessions.attachExisting('selected', 0, date);
        }, [sessions]);
        return (
          <ConversationScreen
            isEntryCurrent={owner}
            onBack={jest.fn()}
            onOpenSource={openSource}
            onSend={send}
          />
        );
      }
      ui = await render(
        <ConversationSourcePresentationScopes
          owner={owner}
          services={{ dailyReportSources: resolve }}
          onOpenSource={openSource}
        >
          <ConversationSessionsProvider
            options={{
              restoreSession: replay,
              restoreSessionPage: replay,
              retention: createConversationSessionRetention({
                openStorage: async () => f.storage,
                createId: () => 'unused',
                now: () => date,
              }),
              readSavedHistoryDisplay: conversationSavedHistoryDisplayOption(
                async () => f.storage,
              ),
            }}
          >
            <RestoredConversation />
          </ConversationSessionsProvider>
        </ConversationSourcePresentationScopes>,
      );
      await act(async () => {
        await attach();
      });
      expect(screen.getByText('Synthetic report first')).toBeVisible();
      jest.useFakeTimers();
      expect(resolve).not.toHaveBeenCalled();
      const pills = screen.getAllByTestId(/-report-sources$/);
      const tap = async (index: number, target: typeof first) => {
        await fireEvent.press(pills[index]!);
        expect(screen.getByTestId(sheet)).toBeVisible();
        expect(screen.getByTestId(loading)).toBeVisible();
        expect(held.has(target.runId)).toBe(false);
        await fireEvent(
          screen.getByTestId('ai-feature-source-detail'),
          'layout',
        );
        await waitFor(() => expect(held.has(target.runId)).toBe(true));
        expect(resolve).toHaveBeenLastCalledWith(
          target.identity,
          target.runId,
          target.revision,
          expect.any(AbortSignal),
          'presentation',
        );
        expect(screen.getByTestId(loading)).toBeVisible();
        expect(screen.queryByText(sourceLabel)).toBeNull();
      };
      const release = async (target: typeof first, invocation: number) => {
        await act(async () => {
          held.get(target.runId)!.release();
          await resolve.mock.results[invocation]!.value;
        });
      };

      await tap(0, first);
      // Time passing cannot reveal the source before the held read returns.
      await act(() => jest.advanceTimersByTime(1_250));
      expect(screen.getByTestId(loading)).toBeVisible();
      expect(screen.queryByText(sourceLabel)).toBeNull();
      if (action === 'dismiss') {
        await fireEvent.press(
          screen.getByTestId('conversation-personal-source-close'),
        );
        expect(held.get(first.runId)?.signal.aborted).toBe(true);
      }
      if (second) {
        await tap(1, second);
        expect(held.get(first.runId)?.signal.aborted).toBe(true);
      }
      if (action === 'delete')
        await f.repository.delete('health_observation', f.inside.id);
      await release(first, 0);
      if (second) {
        expect(screen.getByTestId(loading)).toBeVisible();
        expect(screen.queryByText(sourceLabel)).toBeNull();
        await release(second, 1);
      }
      if (action !== 'dismiss') {
        expect(screen.getByText(sourceLabel)).toBeVisible();
        expect(screen.queryByTestId(loading)).toBeNull();
      } else {
        expect(screen.queryByTestId(sheet)).toBeNull();
        expect(screen.queryByText(sourceLabel)).toBeNull();
      }
      if (action === 'delete') {
        // The list stays, and only the deleted record's own link is missing.
        const listed = await resolve.mock.results[0]!.value;
        if (listed.status !== 'current') throw new Error('Missing sources.');
        expect(listed.sources).toHaveLength(1);
        expect(
          await f.registry.readSource(
            listed.sources[0]!,
            new AbortController().signal,
            'saved-source',
          ),
        ).toEqual({ status: 'missing' });
        // The display-only archive stays readable when the original is gone.
        expect(screen.getByText('Synthetic report first')).toBeVisible();
      }
      expect(openSource).not.toHaveBeenCalled();
      expect(send).not.toHaveBeenCalled();
      expect(replay).not.toHaveBeenCalled();
    } finally {
      await ui?.unmount();
      AppState.currentState = originalPhase;
      Platform.OS = originalPlatform;
      jest.useRealTimers();
      jest.clearAllMocks();
      f.close();
    }
  },
);
